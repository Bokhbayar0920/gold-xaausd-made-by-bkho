# One forward-test cycle: read-only MT5 fetch, then the ledger runner. Scheduled hourly by the "GoldForwardTest" task.
# Writes a log to evaluation/forward/data/run.log (gitignored). Never writes to research/data/raw. Never places an order.
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $root
New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot "data") | Out-Null
$log = Join-Path $PSScriptRoot "data\run.log"
function Log($m) { Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date).ToUniversalTime().ToString("s"), $m) -Encoding utf8 }
Log "cycle start"
# cmd handles the redirection so stderr text (a Node deprecation notice) is not turned into a PowerShell error
cmd /c "python -I evaluation/forward/fetch.py >> `"$log`" 2>&1"
if ($LASTEXITCODE -ne 0) { Log "fetch FAILED (MT5 terminal closed?) exit $LASTEXITCODE; ledger not touched"; exit 1 }
cmd /c "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/forward/run.mts >> `"$log`" 2>&1"
if ($LASTEXITCODE -ne 0) { Log "runner FAILED exit $LASTEXITCODE (see lines above)"; exit $LASTEXITCODE }
Log "cycle ok"
