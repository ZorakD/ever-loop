$ErrorActionPreference = "SilentlyContinue"
$root = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$officeDir = Join-Path $root "office"
$env:PATH = "C:\Program Files\nodejs;$env:PATH"
$env:NEXT_TELEMETRY_DISABLED = "1"
$url = "http://localhost:4310"

function Test-OfficePort {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $ar = $client.BeginConnect("127.0.0.1", 4310, $null, $null)
    $ok = $ar.AsyncWaitHandle.WaitOne(200, $false)
    if ($ok -and $client.Connected) { $client.EndConnect($ar); $client.Close(); return $true }
    $client.Close()
  } catch {}
  return $false
}

if (-not (Test-OfficePort)) {
  $npmCmd = if (Test-Path "C:\Program Files\nodejs\npm.cmd") { "C:\Program Files\nodejs\npm.cmd" } else { "npm.cmd" }
  $nodeExe = if (Test-Path "C:\Program Files\nodejs\node.exe") { "C:\Program Files\nodejs\node.exe" } else { "node" }

  if (-not (Test-Path (Join-Path $root "node_modules"))) {
    & $npmCmd install --prefix $root | Out-Null
  }
  if (-not (Test-Path (Join-Path $officeDir "node_modules"))) {
    & $npmCmd install --prefix $officeDir | Out-Null
  }

  $nextBuild = (Test-Path (Join-Path $officeDir ".next\BUILD_ID")) -or (Test-Path (Join-Path $officeDir ".next\prerender-manifest.json"))
  if ($nextBuild) {
    Start-Process -FilePath $nodeExe -ArgumentList "server.ts", "--auto-close" -WorkingDirectory $officeDir -WindowStyle Hidden
  } else {
    Start-Process -FilePath $npmCmd -ArgumentList "--prefix", "office", "start" -WorkingDirectory $root -WindowStyle Hidden
  }

  for ($i = 0; $i -lt 60; $i++) {
    if (Test-OfficePort) { break }
    Start-Sleep -Milliseconds 300
  }
}

Start-Process $url
