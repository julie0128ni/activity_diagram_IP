<#
.SYNOPSIS
Zero-dependency Windows PowerShell HTTP + REST Persistence Server for Activity Diagram Studio.
Works out-of-the-box on Windows without installing Node.js or Python!

.EXAMPLE
powershell -ExecutionPolicy Bypass -File .\start-server.ps1 -Port 8080
#>
param(
  [string]$HostAddress = "127.0.0.1",
  [int]$Port = 8080
)

$ErrorActionPreference = "Stop"
$BaseDir   = Split-Path -Parent $MyInvocation.MyCommand.Path
$PublicDir = Join-Path $BaseDir "public"
$DataDir   = Join-Path $BaseDir "data"
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

$MimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".js"   = "text/javascript; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".ico"  = "image/x-icon"
}

function Send-HttpResponse($Stream, [int]$StatusCode, [string]$StatusText, [byte[]]$BodyBytes, [string]$ContentType) {
  $header = "HTTP/1.1 $StatusCode $StatusText`r`n" +
            "Content-Type: $ContentType`r`n" +
            "Content-Length: $($BodyBytes.Length)`r`n" +
            "Cache-Control: no-store`r`n" +
            "Connection: close`r`n`r`n"
  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
  $Stream.Write($headerBytes, 0, $headerBytes.Length)
  if ($BodyBytes.Length -gt 0) {
    $Stream.Write($BodyBytes, 0, $BodyBytes.Length)
  }
  $Stream.Flush()
}

function Send-Json($Stream, [int]$StatusCode, [string]$StatusText, $Obj) {
  $json = ConvertTo-Json $Obj -Depth 20 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  Send-HttpResponse $Stream $StatusCode $StatusText $bytes "application/json; charset=utf-8"
}

function Get-FlowType($Edge) {
  $value = if ($Edge.flowType) { $Edge.flowType } elseif ($Edge.edgeType) { $Edge.edgeType } elseif ($Edge.type) { $Edge.type } elseif ($Edge.kind) { $Edge.kind } else { "" }
  if ([string]$value -match "object|data") { return "object" }
  return "control"
}

function Get-HierarchyAncestors($Doc, $Id) {
  $records = @{}
  foreach ($hierarchy in @($Doc.hierarchies)) { $records[$hierarchy.id] = $hierarchy }
  $seen = @{}
  while ($Id -and -not $seen.ContainsKey([string]$Id)) {
    $seen[[string]$Id] = $true
    $Id = $records[[string]$Id].parentId
  }
  return $seen
}

function Test-HierarchyDocument($Doc) {
  if ($null -eq $Doc.hierarchies) { return $null }
  $records = @($Doc.hierarchies)
  $byId = @{}
  foreach ($hierarchy in $records) {
    if ($null -eq $hierarchy -or [string]::IsNullOrEmpty([string]$hierarchy.id) -or $null -eq $hierarchy.memberNodes) {
      return "Invalid hierarchy record."
    }
    if ($byId.ContainsKey([string]$hierarchy.id)) { return "Duplicate hierarchy ID: $($hierarchy.id)." }
    $byId[[string]$hierarchy.id] = $hierarchy
  }
  foreach ($hierarchy in $records) {
    $seen = @{}
    $parentId = $hierarchy.parentId
    while ($null -ne $parentId) {
      if (-not $byId.ContainsKey([string]$parentId)) { return "Missing parent hierarchy: $parentId." }
      if ($seen.ContainsKey([string]$parentId)) { return "Parent cycle involving hierarchy $($hierarchy.id)." }
      $seen[[string]$parentId] = $true
      $parentId = $byId[[string]$parentId].parentId
    }
  }
  $nodes = @($Doc.nodes)
  $edges = @($Doc.edges)
  $allNodes = @{}
  foreach ($node in $nodes) { $allNodes[[string]$node.id] = $true }
  $groups = @{}
  foreach ($hierarchy in $records) {
    $members = @{}
    foreach ($member in @($hierarchy.memberNodes)) { $members[[string]$member] = $true }
    if ($members.Count -eq 0 -or -not $members.ContainsKey([string]$hierarchy.entryNode) -or @($hierarchy.memberNodes).Count -ne $members.Count) {
      return "A region must contain a valid entry and at least one node."
    }
    foreach ($member in $members.Keys) { if (-not $allNodes.ContainsKey($member)) { return "A region must contain a valid entry and at least one node." } }
    if ($null -ne $hierarchy.parentId) {
      $parent = $byId[[string]$hierarchy.parentId]
      if ($null -eq $parent) { return "Cannot cross the parent boundary." }
      foreach ($member in $members.Keys) {
        if (-not @($parent.memberNodes).Contains($member)) { return "Cannot cross the parent boundary." }
      }
    }
    $seen = @{}
    $queue = New-Object System.Collections.Queue
    $queue.Enqueue([string]$hierarchy.entryNode)
    while ($queue.Count -gt 0) {
      $node = [string]$queue.Dequeue()
      if ($seen.ContainsKey($node) -or -not $members.ContainsKey($node)) { continue }
      $seen[$node] = $true
      foreach ($edge in $edges) { if ([string]$edge.from -eq $node) { $queue.Enqueue([string]$edge.to) } }
    }
    if ($seen.Count -ne $members.Count) { return "Multiple independent entry branches or unreachable members." }
    foreach ($edge in $edges) {
      if (-not $members.ContainsKey([string]$edge.from) -and $members.ContainsKey([string]$edge.to) -and (Get-FlowType $edge) -eq "control" -and [string]$edge.to -ne [string]$hierarchy.entryNode) {
        return "External control flow enters a non-entry node."
      }
    }
    foreach ($node in $nodes) {
      if ($members.ContainsKey([string]$node.id) -and [string]$node.type -eq "join") {
        $inside = $false; $outside = $false
        foreach ($edge in $edges) {
          if ([string]$edge.to -eq [string]$node.id -and (Get-FlowType $edge) -eq "control") {
            if ($members.ContainsKey([string]$edge.from)) { $inside = $true } else { $outside = $true }
          }
        }
        if ($inside -and $outside) { return "Join would mix internal and external parallel branches." }
      }
    }
    $groups[[string]$hierarchy.id] = $members
  }
  for ($i = 0; $i -lt $records.Count; $i++) {
    $members = $groups[[string]$records[$i].id]
    for ($j = $i + 1; $j -lt $records.Count; $j++) {
      $other = $groups[[string]$records[$j].id]
      $ancestor = Get-HierarchyAncestors $Doc $records[$i].parentId
      $otherAncestor = Get-HierarchyAncestors $Doc $records[$j].parentId
      if ($ancestor.ContainsKey([string]$records[$j].id) -or $otherAncestor.ContainsKey([string]$records[$i].id)) { continue }
      foreach ($member in $members.Keys) {
        if ($other.ContainsKey($member)) { return "Unrelated hierarchies $($records[$i].id) and $($records[$j].id) overlap." }
      }
    }
  }
  return $null
}

function Test-Document($Doc) {
  if ($null -eq $Doc -or $null -eq $Doc.lanes -or $null -eq $Doc.nodes -or $null -eq $Doc.edges) { return "document must contain lanes, nodes, and edges arrays" }
  $ids = @{}
  foreach ($node in @($Doc.nodes)) {
    if ($null -eq $node -or [string]::IsNullOrEmpty([string]$node.id)) { return "every node needs an id" }
    if ($ids.ContainsKey([string]$node.id)) { return "duplicate node id `"$($node.id)`"" }
    $ids[[string]$node.id] = $true
  }
  foreach ($edge in @($Doc.edges)) {
    $from = if ($null -ne $edge.from) { $edge.from } else { $edge.source }
    $to = if ($null -ne $edge.to) { $edge.to } else { $edge.target }
    if (-not $ids.ContainsKey([string]$from) -or -not $ids.ContainsKey([string]$to)) { return "edge `"$($edge.id)`" refers to an unknown node" }
  }
  return Test-HierarchyDocument $Doc
}

$ip = [System.Net.IPAddress]::Parse($HostAddress)
$listener = [System.Net.Sockets.TcpListener]::new($ip, $Port)
$listener.Start()
Write-Host "Activity Diagram Studio (PowerShell) running at http://${HostAddress}:${Port}/"
Write-Host "Diagrams persisted in $DataDir"

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $stream.ReadTimeout = 5000
      $ms = New-Object System.IO.MemoryStream
      $buf = New-Object byte[] 8192
      $headerEnd = -1
      while ($headerEnd -lt 0) {
        $read = $stream.Read($buf, 0, $buf.Length)
        if ($read -le 0) { break }
        $ms.Write($buf, 0, $read)
        $arr = $ms.ToArray()
        for ($i = 0; $i -le $arr.Length - 4; $i++) {
          if ($arr[$i] -eq 13 -and $arr[$i+1] -eq 10 -and $arr[$i+2] -eq 13 -and $arr[$i+3] -eq 10) {
            $headerEnd = $i + 4
            break
          }
        }
      }
      if ($headerEnd -lt 0) { continue }
      $allBytes = $ms.ToArray()
      $headerStr = [System.Text.Encoding]::ASCII.GetString($allBytes, 0, $headerEnd)
      $lines = $headerStr -split "`r`n"
      $reqParts = $lines[0] -split " "
      if ($reqParts.Length -lt 2) { continue }
      $method = $reqParts[0].ToUpperInvariant()
      $rawUrl = $reqParts[1]
      $urlPath = ($rawUrl -split "\?")[0]

      $contentLength = 0
      foreach ($ln in $lines) {
        if ($ln -match "^Content-Length:\s*(\d+)") { $contentLength = [int]$Matches[1] }
      }
      $bodyAlready = $allBytes.Length - $headerEnd
      while ($bodyAlready -lt $contentLength) {
        $read = $stream.Read($buf, 0, [Math]::Min($buf.Length, $contentLength - $bodyAlready))
        if ($read -le 0) { break }
        $ms.Write($buf, 0, $read)
        $bodyAlready += $read
      }
      $finalBytes = $ms.ToArray()
      $bodyText = if ($contentLength -gt 0) {
        [System.Text.Encoding]::UTF8.GetString($finalBytes, $headerEnd, [Math]::Min($contentLength, $finalBytes.Length - $headerEnd))
      } else { "" }

      $segments = @($urlPath.Split("/") | Where-Object { $_ -ne "" })
      if ($segments.Count -ge 1 -and $segments[0] -eq "api") {
        if ($segments.Count -eq 2 -and $segments[1] -eq "ping") {
          Send-Json $stream 200 "OK" @{ ok = $true; runtime = "powershell" }
          continue
        }
        if ($segments.Count -eq 2 -and $segments[1] -eq "diagrams" -and $method -eq "GET") {
          $list = @()
          foreach ($f in Get-ChildItem -Path $DataDir -Filter "*.json" -File) {
            $savedAt = $f.LastWriteTimeUtc.ToString("o")
            try {
              $parsed = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
              if ($parsed.meta -and $parsed.meta.savedAt) { $savedAt = [string]$parsed.meta.savedAt }
            } catch {}
            $list += @{ name = $f.BaseName; savedAt = $savedAt; size = $f.Length }
          }
          $jsonArr = if ($list.Count -eq 0) { "[]" } elseif ($list.Count -eq 1) { "[" + (ConvertTo-Json $list[0] -Compress) + "]" } else { ConvertTo-Json $list -Compress }
          Send-HttpResponse $stream 200 "OK" ([System.Text.Encoding]::UTF8.GetBytes($jsonArr)) "application/json; charset=utf-8"
          continue
        }
        if ($segments.Count -eq 3 -and $segments[1] -eq "diagrams") {
          $name = [System.Uri]::UnescapeDataString($segments[2])
          if ($name -notmatch "^[\p{L}\p{N}_\-]{1,64}$") {
            Send-Json $stream 400 "Bad Request" @{ error = "invalid name" }
            continue
          }
          $filePath = Join-Path $DataDir "$name.json"
          if ($method -eq "GET") {
            if (-not (Test-Path -LiteralPath $filePath)) {
              Send-Json $stream 404 "Not Found" @{ error = "not found" }
            } else {
              $raw = [System.IO.File]::ReadAllBytes($filePath)
              Send-HttpResponse $stream 200 "OK" $raw "application/json; charset=utf-8"
            }
            continue
          }
          if ($method -eq "PUT") {
            try {
              $doc = $bodyText | ConvertFrom-Json -ErrorAction Stop
            } catch {
              Send-Json $stream 400 "Bad Request" @{ error = "invalid JSON" }
              continue
            }
            $problem = Test-Document $doc
            if ($problem) {
              Send-Json $stream 400 "Bad Request" @{ error = $problem }
              continue
            }
            $tmpPath = "$filePath.tmp"
            [System.IO.File]::WriteAllText($tmpPath, $bodyText, [System.Text.UTF8Encoding]::new($false))
            Move-Item -LiteralPath $tmpPath -Destination $filePath -Force
            Send-Json $stream 200 "OK" @{ ok = $true; name = $name }
            continue
          }
          if ($method -eq "DELETE") {
            if (Test-Path -LiteralPath $filePath) { Remove-Item -LiteralPath $filePath -Force }
            Send-Json $stream 200 "OK" @{ ok = $true }
            continue
          }
        }
        Send-Json $stream 404 "Not Found" @{ error = "not found" }
        continue
      }

      $rel = if ($urlPath -eq "/" -or $urlPath -eq "") { "index.html" } else { ([System.Uri]::UnescapeDataString($urlPath)).TrimStart("/") }
      $fullTarget = [System.IO.Path]::GetFullPath((Join-Path $PublicDir $rel))
      $fullPublic = [System.IO.Path]::GetFullPath($PublicDir)
      if (-not $fullTarget.StartsWith($fullPublic) -or -not (Test-Path -LiteralPath $fullTarget -PathType Leaf)) {
        Send-HttpResponse $stream 404 "Not Found" ([System.Text.Encoding]::UTF8.GetBytes("Not Found")) "text/plain; charset=utf-8"
        continue
      }
      $ext = [System.IO.Path]::GetExtension($fullTarget).ToLowerInvariant()
      $ct = if ($MimeTypes.ContainsKey($ext)) { $MimeTypes[$ext] } else { "application/octet-stream" }
      $fileBytes = [System.IO.File]::ReadAllBytes($fullTarget)
      Send-HttpResponse $stream 200 "OK" $fileBytes $ct
    } finally {
      $client.Close()
    }
  }
} finally {
  $listener.Stop()
}
