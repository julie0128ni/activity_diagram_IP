#!/usr/bin/env python3
"""
Zero-dependency Python 3 static + REST persistence server.
100% API-compatible with `server.js` (`/api/ping`, `/api/diagrams`, `/api/diagrams/<name>`),
allowing users or TAs with Python 3 (and without Node.js) to serve `./public` and `./data`.

Usage:
    python server.py --port 8080
"""

from __future__ import annotations

import argparse
import datetime
import json
import math
import mimetypes
import os
import re
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
DATA_DIR = BASE_DIR / "data"
NAME_RE = re.compile(r"^[\w\-]{1,64}$", re.UNICODE)


def _finite(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _flow_type(edge):
    value = edge.get("flowType") or edge.get("edgeType") or edge.get("type") or edge.get("kind") or ""
    return "object" if re.search(r"object|data", str(value), re.I) else "control"


def _walk(doc, root, allowed):
    seen = set()
    queue = [root]
    while queue:
        node = queue.pop(0)
        if node in seen or node not in allowed:
            continue
        seen.add(node)
        for edge in doc.get("edges", []):
            if edge.get("from") == node:
                queue.append(edge.get("to"))
    return seen


def _parallel_groups(doc):
    next_nodes = {}
    incoming = {}
    for edge in doc.get("edges", []):
        if _flow_type(edge) != "control":
            continue
        next_nodes.setdefault(edge.get("from"), set()).add(edge.get("to"))
        incoming.setdefault(edge.get("to"), set()).add(edge.get("from"))
    sync_types = {"join", "action", "accepteventaction", "sendsignalaction"}
    targets = [n for n in doc.get("nodes", []) if n.get("type") in sync_types and len(incoming.get(n.get("id"), set())) > 1]
    groups = []
    for fork in [n for n in doc.get("nodes", []) if n.get("type") == "fork"]:
        branches = next_nodes.get(fork.get("id"), set())
        if len(branches) < 2:
            continue
        for target in targets:
            inputs = {}
            for branch in branches:
                seen = {fork.get("id")}
                pending = [(fork.get("id"), branch)]
                sources = set()
                while pending:
                    source, node = pending.pop()
                    if node == target.get("id"):
                        sources.add(source)
                        continue
                    if node in seen:
                        continue
                    seen.add(node)
                    for to in next_nodes.get(node, set()):
                        pending.append((node, to))
                if sources:
                    inputs[branch] = sources
            related = set()
            entries = list(inputs.items())
            for index, (branch, sources) in enumerate(entries):
                for other, other_sources in entries[index + 1:]:
                    if sources.issubset(other_sources) or other_sources.issubset(sources):
                        continue
                    related.add(branch)
                    related.add(other)
            if len(related) > 1:
                groups.append({"fork": fork.get("id"), "join": target.get("id"),
                               "implicit": target.get("type") != "join", "branches": list(related)})
    return groups


def _hierarchy_ancestors(doc, node_id):
    ancestors = set()
    records = {h.get("id"): h for h in doc.get("hierarchies", [])}
    while node_id and node_id not in ancestors:
        ancestors.add(node_id)
        node_id = records.get(node_id, {}).get("parentId")
    return ancestors


def _validate_hierarchy_region(doc, ids, root, parent_id=None, editing_id=None, groups=None):
    members = set(ids)
    all_nodes = {n.get("id") for n in doc.get("nodes", [])}
    if not members or root not in members or not members.issubset(all_nodes):
        return "A region must contain a valid entry and at least one node."
    if len(members) != len(ids):
        return "Duplicate member node."
    records = {h.get("id"): h for h in doc.get("hierarchies", [])}
    parent = records.get(parent_id)
    if parent_id and (not parent or not members.issubset(set(parent.get("memberNodes", [])))):
        return "Cannot cross the parent boundary."
    if len(_walk(doc, root, members)) != len(members):
        return "Multiple independent entry branches or unreachable members."
    incoming = [e for e in doc.get("edges", []) if e.get("from") not in members and e.get("to") in members]
    if any(_flow_type(e) == "control" and e.get("to") != root for e in incoming):
        return "External control flow enters a non-entry node."
    groups = groups or _parallel_groups(doc)
    for node in [n for n in doc.get("nodes", []) if n.get("id") in members and
                 (n.get("type") == "join" or any(g.get("implicit") and g.get("join") == n.get("id") for g in groups))]:
        edges = [e for e in doc.get("edges", []) if e.get("to") == node.get("id") and _flow_type(e) == "control"]
        if any(e.get("from") in members for e in edges) and any(e.get("from") not in members for e in edges):
            return "Join would mix internal and external parallel branches." if node.get("type") == "join" else f"Action {node.get('id')} may synchronize parallel control inputs across the boundary."
    for group in groups:
        if group.get("fork") in members and any(b in members for b in group.get("branches", [])) and any(b not in members for b in group.get("branches", [])):
            return f"Fork {group.get('fork')} has parallel branches to {'synchronizing action' if group.get('implicit') else 'join'} {group.get('join')} on both sides of the boundary. Include all branch starts or leave them all outside."
    ancestors = _hierarchy_ancestors(doc, parent_id)
    for hierarchy in doc.get("hierarchies", []):
        if hierarchy.get("id") == editing_id or hierarchy.get("id") in ancestors:
            continue
        other_members = set(hierarchy.get("memberNodes", []))
        parents = _hierarchy_ancestors(doc, hierarchy.get("parentId"))
        child = parents.__contains__(editing_id)
        if child and not other_members.issubset(members):
            return "Cannot split or exclude an existing child hierarchy."
        if not child and members.intersection(other_members) and not other_members.issubset(members):
            return "Hierarchies cannot partially overlap."
    return None


def _validate_hierarchy_document(doc):
    records = doc.get("hierarchies")
    if records is None:
        return None
    if not isinstance(records, list):
        return "Invalid hierarchy records."
    by_id = {}
    for hierarchy in records:
        if not isinstance(hierarchy, dict) or not isinstance(hierarchy.get("id"), str) or not hierarchy.get("id") or not isinstance(hierarchy.get("memberNodes"), list):
            return "Invalid hierarchy record."
        if hierarchy.get("id") in by_id:
            return f"Duplicate hierarchy ID: {hierarchy.get('id')}."
        by_id[hierarchy.get("id")] = hierarchy
    chains = {}
    for hierarchy in records:
        seen = {hierarchy.get("id")}
        parent_id = hierarchy.get("parentId")
        while parent_id is not None:
            if parent_id not in by_id:
                return f"Missing parent hierarchy: {parent_id}."
            if parent_id in seen:
                return f"Parent cycle involving hierarchy {hierarchy.get('id')}."
            seen.add(parent_id)
            parent_id = by_id[parent_id].get("parentId")
        chains[hierarchy.get("id")] = seen
    groups = _parallel_groups(doc)
    for hierarchy in records:
        problem = _validate_hierarchy_region(doc, hierarchy.get("memberNodes"), hierarchy.get("entryNode"), hierarchy.get("parentId"), hierarchy.get("id"), groups)
        if problem:
            return problem
    for index, hierarchy in enumerate(records):
        members = set(hierarchy.get("memberNodes", []))
        for other in records[index + 1:]:
            if hierarchy.get("id") in chains.get(other.get("id"), set()) or other.get("id") in chains.get(hierarchy.get("id"), set()):
                continue
            if members.intersection(other.get("memberNodes", [])):
                return f"Unrelated hierarchies {hierarchy.get('id')} and {other.get('id')} overlap."
    return None


def _node_type(node):
    """Match layout-engine.normType and model.nodeType for hierarchy validation."""
    def normalize(value):
        key = re.sub(r"[\s_-]", "", str(value).lower())
        return _NODE_TYPES.get(key, "action")

    result = normalize(next((node[k] for k in ("type", "kind", "nodeType") if node.get(k) is not None), "action"))
    if result == "action" and node.get("originalNodeType"):
        return normalize(node["originalNodeType"])
    return result


_NODE_TYPES = {
    alias: canonical
    for canonical, aliases in {
        "initial": "start initial initialnode",
        "final": "end final activityfinal activityfinalnode finalnode",
        "flowfinal": "flowfinal flowfinalnode",
        "decision": "decision decisionnode branch choice",
        "merge": "merge mergenode",
        "fork": "fork forknode sync synchronization",
        "join": "join joinnode",
        "object": "object objectnode",
        "structuredactivity": "structuredactivity structuredactivitynode",
        "accepteventaction": "accepteventaction",
        "sendsignalaction": "sendsignalaction",
        "exceptionhandler": "exceptionhandler",
    }.items()
    for alias in aliases.split()
}


def _node_id(value):
    """Match JavaScript's string form for integral JSON numbers such as 1.0."""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value)


def _endpoint(edge, keys):
    """Match model.js edgeEndpoints without changing the stored document."""
    result = None
    for key in keys:
        value = edge.get(key)
        if value is None:
            continue
        if isinstance(value, dict):
            value = value.get("id")
        if not isinstance(value, str) and not _finite(value):
            raise ValueError("Invalid edge endpoint: " + key)
        value = _node_id(value)
        if result is not None and result != value:
            raise ValueError("Conflicting edge endpoints: " + keys[0])
        result = value
    return result


def validate_doc(doc):
    """Graph-integrity and hierarchy check before saving. Returns error or None."""
    if not isinstance(doc, dict):
        return "document must be a JSON object"
    if not all(isinstance(doc.get(k), list) for k in ("lanes", "nodes", "edges")):
        return "document must contain lanes, nodes, and edges arrays"
    ids = set()
    for n in doc["nodes"]:
        if not isinstance(n, dict) or n.get("id") in (None, ""):
            return "every node needs an id"
        if _node_id(n["id"]) in ids:
            return 'duplicate node id "%s"' % n["id"]
        ids.add(_node_id(n["id"]))
        for c in ("x", "y", "width", "height"):
            if n.get(c) is not None and not _finite(n[c]):
                return 'node "%s": %s must be a finite number' % (n["id"], c)
    edges = []
    for e in doc["edges"]:
        if not isinstance(e, dict):
            return "edges must be objects"
        try:
            src = _endpoint(e, ("from", "source", "src", "start"))
            dst = _endpoint(e, ("to", "target", "dst", "end"))
        except ValueError as error:
            return str(error)
        if src not in ids or dst not in ids:
            return 'edge "%s" refers to an unknown node' % e.get("id")
        edges.append({**e, "from": src, "to": dst})
        for p in e.get("waypoints") or []:
            if not isinstance(p, dict) or not _finite(p.get("x")) or not _finite(p.get("y")):
                return 'edge "%s": waypoints must be finite {x, y}' % e.get("id")
    nodes = [{**n, "id": _node_id(n["id"]), "type": _node_type(n)} for n in doc["nodes"]]
    records = doc.get("hierarchies")
    if isinstance(records, list):
        normalized = []
        for h in records:
            if not isinstance(h, dict) or not isinstance(h.get("memberNodes"), list):
                return "Invalid hierarchy record."
            refs = [h.get("entryNode"), *h["memberNodes"]]
            if any(not isinstance(ref, str) and not _finite(ref) for ref in refs):
                return "Invalid hierarchy node reference."
            normalized.append({**h, "entryNode": _node_id(h["entryNode"]),
                               "memberNodes": list(map(_node_id, h["memberNodes"]))})
        records = normalized
    return _validate_hierarchy_document({**doc, "nodes": nodes, "edges": edges, "hierarchies": records})


class StudioHandler(BaseHTTPRequestHandler):
    data_dir: Path = DATA_DIR

    def log_message(self, fmt: str, *args: Any) -> None:
        print(f"[server.py] {self.address_string()} - {fmt % args}")

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        parts = [p for p in path.split("/") if p]
        if parts and parts[0] == "api":
            self._handle_api_get(parts[1:])
            return
        self._serve_static(path)

    def do_PUT(self) -> None:
        path = urlparse(self.path).path
        parts = [p for p in path.split("/") if p]
        if len(parts) == 3 and parts[0] == "api" and parts[1] == "diagrams":
            name = unquote(parts[2])
            if not NAME_RE.match(name):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid name"})
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 5 * 1024 * 1024:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid body size"})
                return
            try:
                doc = json.loads(self.rfile.read(length).decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid JSON"})
                return
            problem = validate_doc(doc)
            if problem:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": problem})
                return
            self.data_dir.mkdir(parents=True, exist_ok=True)
            target = self.data_dir / f"{name}.json"
            tmp = self.data_dir / f"{name}.json.tmp"
            tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, target)
            self._send_json(HTTPStatus.OK, {"ok": True, "name": name})
            return
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})

    def do_DELETE(self) -> None:
        path = urlparse(self.path).path
        parts = [p for p in path.split("/") if p]
        if len(parts) == 3 and parts[0] == "api" and parts[1] == "diagrams":
            name = unquote(parts[2])
            if not NAME_RE.match(name):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid name"})
                return
            target = self.data_dir / f"{name}.json"
            if target.exists():
                target.unlink()
            self._send_json(HTTPStatus.OK, {"ok": True})
            return
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})

    def _handle_api_get(self, parts: list[str]) -> None:
        if parts == ["ping"]:
            self._send_json(HTTPStatus.OK, {"ok": True, "runtime": "python"})
            return
        if parts == ["diagrams"]:
            self.data_dir.mkdir(parents=True, exist_ok=True)
            items = []
            for f in sorted(self.data_dir.glob("*.json")):
                saved_at = ""
                try:
                    saved_at = (json.loads(f.read_text(encoding="utf-8")).get("meta") or {}).get("savedAt") or ""
                except (OSError, ValueError):
                    pass
                stat = f.stat()
                if not saved_at:
                    saved_at = datetime.datetime.fromtimestamp(stat.st_mtime, tz=datetime.timezone.utc).isoformat()
                items.append({"name": f.stem, "savedAt": saved_at, "size": stat.st_size})
            self._send_json(HTTPStatus.OK, items)
            return
        if len(parts) == 2 and parts[0] == "diagrams":
            name = unquote(parts[1])
            if not NAME_RE.match(name):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid name"})
                return
            target = self.data_dir / f"{name}.json"
            if not target.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})
                return
            raw = target.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)
            return
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})

    def _serve_static(self, req_path: str) -> None:
        rel = "index.html" if req_path in ("/", "") else unquote(req_path).lstrip("/")
        target = (PUBLIC_DIR / rel).resolve()
        if not str(target).startswith(str(PUBLIC_DIR.resolve())) or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return
        mime, _ = mimetypes.guess_type(str(target))
        if target.suffix == ".js":
            mime = "text/javascript; charset=utf-8"
        elif target.suffix == ".css":
            mime = "text/css; charset=utf-8"
        elif target.suffix == ".html":
            mime = "text/html; charset=utf-8"
        elif target.suffix == ".svg":
            mime = "image/svg+xml"
        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _send_json(self, status: HTTPStatus, payload: Any) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)


def main() -> None:
    parser = argparse.ArgumentParser(description="Activity Diagram Studio Python Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--data", default=str(DATA_DIR))
    args = parser.parse_args()
    StudioHandler.data_dir = Path(args.data).resolve()
    StudioHandler.data_dir.mkdir(parents=True, exist_ok=True)
    srv = ThreadingHTTPServer((args.host, args.port), StudioHandler)
    print(f"Activity Diagram Studio (Python) running at http://{args.host}:{args.port}/")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        srv.server_close()


if __name__ == "__main__":
    main()
