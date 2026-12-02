$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '../..')
python -m PyInstaller scraper-sidecar.spec --noconfirm --clean
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$destino = New-Item -ItemType Directory -Force 'src-tauri/binaries'
Copy-Item -LiteralPath 'dist/scraper-sidecar.exe' -Destination (Join-Path $destino 'scraper-sidecar-x86_64-pc-windows-msvc.exe') -Force
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $destino 'ms-playwright'
python -m playwright install chromium
exit $LASTEXITCODE
