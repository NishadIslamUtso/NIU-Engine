$ErrorActionPreference = 'Stop'
$origin = 'http://127.0.0.1:8777'
$assetsJson = (Invoke-WebRequest -UseBasicParsing -Uri "$origin/api/assets" -TimeoutSec 20).Content
$assets = $assetsJson | ConvertFrom-Json
if ($assets -isnot [System.Array]) { $assets = @($assets.assets, $assets.items, $assets) }
$rigged = @($assets | Where-Object { $_.rigged -and $_.clips -and $_.clips.Count -gt 0 })
Write-Host "TOTAL_ASSETS=$($assets.Count) RIGGED_WITH_CLIPS=$($rigged.Count)"
foreach ($a in $assets | Select-Object -First 12) {
  $clipNames = if ($a.clips) { ($a.clips | ForEach-Object { $_.name }) -join ',' } else { '' }
  Write-Host "ASSET kind=$($a.kind) name=$($a.name) rigged=$($a.rigged) finished=$($a.finished) clips=[$clipNames]"
}
if ($rigged.Count -eq 0) { Write-Host NO_RIGGED_ASSET; Remove-Item -LiteralPath $PSCommandPath -Force; exit 0 }
$a = $rigged[0]
Write-Host "CHOSEN rigged=$($a.rigged)"
$candidates = @($a.rigged, "/output/$($a.rigged)", "/viewer/$($a.rigged)", "/files/$($a.rigged)")
$bytes = $null
foreach ($cand in $candidates) {
  $url = $cand
  if ($url -notmatch '^https?://') { $url = "$origin/$($cand.TrimStart('/'))" }
  try {
    $req = [System.Net.HttpWebRequest]::Create($url)
    $req.Timeout = 20000
    $req.AddRange(0, 900000)
    $resp = $req.GetResponse()
    $stream = $resp.GetResponseStream()
    $ms = New-Object IO.MemoryStream
    $buf = New-Object byte[] 16384
    while ($ms.Length -lt 900000) {
      $n = $stream.Read($buf, 0, $buf.Length)
      if ($n -le 0) { break }
      $ms.Write($buf, 0, $n)
    }
    $stream.Close(); $resp.Close()
    $bytes = $ms.ToArray()
    Write-Host "FETCHED $url BYTES=$($bytes.Length)"
    break
  } catch {
    Write-Host "TRY_FAIL $url ($($_.Exception.Message))"
  }
}
if (-not $bytes -or $bytes.Length -lt 20) { Write-Host GLB_FETCH_FAILED; Remove-Item -LiteralPath $PSCommandPath -Force; exit 0 }
$magic = [Text.Encoding]::ASCII.GetString($bytes, 0, 4)
$jsonLen = [BitConverter]::ToUInt32($bytes, 12)
Write-Host "MAGIC=$magic JSON_LEN=$jsonLen"
$jsonText = [Text.Encoding]::UTF8.GetString($bytes, 20, [Math]::Min([int]$jsonLen, $bytes.Length - 20))
$gltf = $jsonText | ConvertFrom-Json
$nodes = $gltf.nodes
$skin = if ($gltf.skins) { $gltf.skins[0] } else { $null }
Write-Host "NODES=$($nodes.Count) SKINS=$(@($gltf.skins).Count) ANIMS=$(@($gltf.animations).Count)"
if ($skin) {
  $jointSet = @{}
  foreach ($j in $skin.joints) { $jointSet[[int]$j] = $true }
  Write-Host "JOINTS=$($skin.joints.Count) SKELETON_ROOT=$($skin.skeleton)"
  function Show-Tree($idx, $depth) {
    $node = $nodes[$idx]
    $mark = if ($jointSet.ContainsKey([int]$idx)) { 'BONE' } else { 'node' }
    $tr = ''
    if ($node.translation) { $tr = 't=[' + (($node.translation | ForEach-Object { [Math]::Round([double]$_, 3) }) -join ',') + ']' }
    Write-Host ("  " * $depth + "[$mark] $($node.name) $tr")
    if ($node.children) { foreach ($c in $node.children) { Show-Tree ([int]$c) ($depth + 1) } }
  }
  if ($skin.skeleton -ne $null) { Show-Tree ([int]$skin.skeleton) 0 }
  else { foreach ($j in $skin.joints) { Show-Tree ([int]$j) 0 } }
}
Write-Host "=== ANIMATIONS ==="
foreach ($anim in @($gltf.animations)) {
  $dur = 'n/a'
  if ($anim.samplers -and $anim.samplers.Count -gt 0) {
    $accIdx = [int]$anim.samplers[0].input
    $acc = $gltf.accessors[$accIdx]
    if ($acc.max) { $dur = [Math]::Round([double]$acc.max[0], 2) }
  }
  $targets = @($anim.channels | ForEach-Object { $nodes[[int]$_.target.node].name } | Sort-Object -Unique)
  Write-Host "CLIP name=$($anim.name) dur=$dur channels=$($anim.channels.Count) bones=[$($targets -join ',')]"
}
Write-Host "=== viewer.js bone style ==="
try {
  $viewer = (Invoke-WebRequest -UseBasicParsing -Uri "$origin/viewer/studio/viewer.js" -TimeoutSec 20).Content
  foreach ($pat in @('CapsuleGeometry', 'SphereGeometry', 'CylinderGeometry', 'LineSegments', 'SkeletonHelper', 'boneColor', 'jointColor', '0x[0-9A-Fa-f]{6}')) {
    $hits = [regex]::Matches($viewer, "[^\n]{0,80}$pat[^\n]{0,80}") | ForEach-Object { $_.Value.Trim() } | Sort-Object -Unique | Select-Object -First 6
    foreach ($h in $hits) { Write-Host "[$pat] $h" }
  }
} catch { Write-Host "viewer.js fetch failed: $($_.Exception.Message)" }
Remove-Item -LiteralPath $PSCommandPath -Force
Write-Host AF_PROBE3_DONE
