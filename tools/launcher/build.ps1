$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent (Split-Path -Parent $here)
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"

$rc = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin" -Recurse -Filter "rc.exe" -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match "\\x64\\rc\.exe$" } |
  Select-Object -First 1 -ExpandProperty FullName

$resFile = Join-Path $here "icon.res"
$rcFile = Join-Path $here "icon.rc"
$rsFile = Join-Path $here "main.rs"
$outExe = Join-Path $root "EverLoop Studio.exe"

Push-Location $here
try {
  if ($rc -and (Test-Path $rc)) {
    & $rc /nologo /fo $resFile $rcFile
    & rustc $rsFile --edition 2021 -C opt-level=z -C strip=symbols -C panic=abort -C lto=yes -C link-arg="$resFile" -o "$outExe"
  } else {
    & rustc $rsFile --edition 2021 -C opt-level=z -C strip=symbols -C panic=abort -C lto=yes -o "$outExe"
  }
} finally {
  Pop-Location
}

Write-Output ("Built native Rust launcher: $outExe (" + [math]::Round((Get-Item $outExe).Length / 1KB, 1) + " KB)")
