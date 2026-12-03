# Publish the hosted phone site. The database URL is read on this PC and
# sent to Fly as a secret. It is not printed and it is not stored in git.
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Fly = Join-Path $env:USERPROFILE ".fly\bin\flyctl.exe"
$Py = Join-Path $Root "backend\.venv\Scripts\python.exe"
$SecretFile = Join-Path $env:TEMP "flow-phone-db.url"
$App = "flow-phone-books"

if (-not (Test-Path $Fly)) { throw "Fly's command is not installed." }
if (-not (Test-Path $Py)) { throw "The Flow Python environment is missing." }

Set-Location $Root
& $Fly auth whoami | Out-Host
if ($LASTEXITCODE -ne 0) { throw "Sign in to Fly first." }

$apps = & $Fly apps list --json 2>$null
if ($LASTEXITCODE -ne 0 -or -not ($apps -match $App)) {
    & $Fly apps create $App --org personal --yes
    if ($LASTEXITCODE -ne 0) { throw "Could not create the Fly app." }
}

$backend = Join-Path $Root "backend"
try {
    & $Py -c @"
import sys
from pathlib import Path
sys.path.insert(0, r'$backend')
from app.cloud_link_store import live_database_url
url = live_database_url()
if not url:
    raise SystemExit(2)
Path(r'$SecretFile').write_bytes(('LEDGERFLOW_DATABASE_URL=' + url + '\n').encode('ascii'))
"@
    if ($LASTEXITCODE -ne 0) { throw "This computer has no live Supabase link." }
    & cmd.exe /c "`"$Fly`" secrets import -a $App < `"$SecretFile`""
    if ($LASTEXITCODE -ne 0) { throw "Could not store the database secret." }
} finally {
    if (Test-Path -LiteralPath $SecretFile) { Remove-Item -Force -LiteralPath $SecretFile }
}

& $Fly deploy -a $App --ha=false
if ($LASTEXITCODE -ne 0) { throw "The deploy did not finish." }
Write-Host "Phone site: https://$App.fly.dev/m/"
