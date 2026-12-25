"""Run from the repository root with python -B -m unittest discover -s tests."""
import copy
import unittest

from server import validate_doc


class HierarchyImportTests(unittest.TestCase):
    def setUp(self):
        self.doc = {
            "lanes": [], "nodes": [{"id": 1.0}, {"id": 2.0}, {"id": 3}],
            "edges": [{"id": "e", "from": 1.0, "to": 2.0}],
            "hierarchies": [{"id": "h", "entryNode": 1, "memberNodes": [1.0, 2]}],
        }

    def test_numeric_ids_and_duplicate_detection(self):
        before = copy.deepcopy(self.doc)
        self.assertIsNone(validate_doc(self.doc))
        self.assertEqual(self.doc, before)
        self.doc["nodes"].append({"id": "1"})
        self.assertIn("duplicate node", validate_doc(self.doc))

    def test_side_entries_and_conflicting_aliases(self):
        for src in ("from", "source", "src", "start"):
            for dst in ("to", "target", "dst", "end"):
                self.doc["edges"][1:] = [{"id": "side", src: {"id": 3}, dst: "2"}]
                self.assertIn("non-entry", validate_doc(self.doc))
                self.doc["edges"][1][dst] = 1
                self.assertIsNone(validate_doc(self.doc))
        self.doc["edges"][1]["target"] = 2
        self.assertIn("Conflicting", validate_doc(self.doc))

    def test_raw_split_fork(self):
        self.doc["nodes"] = [{"id": i, "type": kind} for i, kind in
                             enumerate(["ForkNode", "Action", "Action", "JoinNode"], 1)]
        self.doc["edges"] = [{"source": a, "target": b} for a, b in
                             [(1, 2), (1, 3), (2, 4), (3, 4)]]
        self.assertIn("parallel branches", validate_doc(self.doc))
