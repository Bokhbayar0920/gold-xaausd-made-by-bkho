#requires -Version 5.1
$ErrorActionPreference = 'Continue'
Get-Process -Name terminal64,terminal,cloudflared -ErrorAction SilentlyContinue |
    Select-Object ProcessName,Id
try {
    Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health' -TimeoutSec 3 | Format-List
} catch { Write-Host 'Bridge /health is unavailable. See .logs and RECOVERY.md.' }
$logDir = Join-Path $PSScriptRoot '.logs'
foreach ($prefix in @('bridge', 'cloudflared')) {
    $log = Get-ChildItem -LiteralPath $logDir -Filter "$prefix.*.err.log" -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($log) {
        Write-Host $log.Name
        Get-Content -LiteralPath $log.FullName -Tail 12
    }
}
