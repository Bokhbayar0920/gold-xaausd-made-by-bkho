#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$PythonExe = '',
    [string]$CloudflaredExe = 'cloudflared'
)

$ErrorActionPreference = 'Stop'
$bridge = $null
$tunnel = $null
$owned = $false
$mutex = New-Object System.Threading.Mutex($false, 'Local\GoldDeskBridge8000')

try {
    try { $owned = $mutex.WaitOne(0) }
    catch [System.Threading.AbandonedMutexException] { $owned = $true }
    if (-not $owned) { throw 'A bridge launcher is already running on port 8000.' }

    # Same minimal .env rules as main.py: existing environment variables win.
    $envFile = Join-Path $PSScriptRoot '.env'
    if (Test-Path -LiteralPath $envFile) {
        foreach ($line in Get-Content -LiteralPath $envFile) {
            if ($line.Trim().StartsWith('#') -or $line -notmatch '^\s*([^=]+?)\s*=(.*)$') { continue }
            $key = $Matches[1].Trim()
            $value = $Matches[2].Trim().Trim([char[]]@([char]39, [char]34))
            if ($null -eq [Environment]::GetEnvironmentVariable($key, 'Process')) {
                [Environment]::SetEnvironmentVariable($key, $value, 'Process')
            }
        }
    }
    if (-not $env:BRIDGE_TOKEN -or $env:BRIDGE_TOKEN.Length -lt 16) {
        throw 'Set BRIDGE_TOKEN (at least 16 characters) in mt5_bridge\.env first.'
    }
    if (-not (Get-Process -Name terminal64,terminal -ErrorAction SilentlyContinue)) {
        throw 'MetaTrader 5 is not running. Open it manually, log in, then run this script again.'
    }
    if ($env:MT5_PATH) {
        $expectedTerminal = (Resolve-Path -LiteralPath $env:MT5_PATH).Path
        $matchingTerminal = Get-Process -Name terminal64,terminal -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -eq $expectedTerminal }
        if (-not $matchingTerminal) { throw 'The terminal configured in MT5_PATH is not running. Open it first.' }
    }
    if (-not $PythonExe) {
        $localPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
        $PythonExe = if (Test-Path -LiteralPath $localPython) { $localPython } else { 'python' }
    }
    $pythonCommand = Get-Command $PythonExe -CommandType Application -ErrorAction SilentlyContinue
    if (-not $pythonCommand) { throw "Python was not found: $PythonExe. Install 64-bit Python with MetaTrader5 support." }
    $tunnelCommand = Get-Command $CloudflaredExe -CommandType Application -ErrorAction SilentlyContinue
    if (-not $tunnelCommand) { throw 'cloudflared was not found. Install it and reopen PowerShell (see RECOVERY.md).' }
    & $pythonCommand.Source -c 'import MetaTrader5, fastapi, uvicorn'
    if ($LASTEXITCODE -ne 0) { throw 'Python dependencies are missing. Run python -m pip install -r mt5_bridge\requirements.txt.' }
    if (Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Port 8000 is already in use. Stop its existing owner before starting another bridge.'
    }
    if ($env:BRIDGE_SSL_CERTFILE -or $env:BRIDGE_SSL_KEYFILE) {
        throw 'This launcher uses loopback HTTP behind Cloudflare TLS. Unset BRIDGE_SSL_CERTFILE and BRIDGE_SSL_KEYFILE.'
    }
    $env:BRIDGE_HOST = '127.0.0.1'
    $env:BRIDGE_PORT = '8000'
    $env:PYTHONUNBUFFERED = '1'
    $env:PYTHONIOENCODING = 'utf-8'
    $logDir = Join-Path $PSScriptRoot '.logs'
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    $stamp = '{0}-{1}' -f (Get-Date -Format 'yyyyMMdd-HHmmss'), ([guid]::NewGuid().ToString('N').Substring(0, 8))
    $bridgeLog = Join-Path $logDir "bridge.$stamp.err.log"
    $tunnelLog = Join-Path $logDir "cloudflared.$stamp.err.log"

    $bridge = Start-Process -FilePath $pythonCommand.Source -ArgumentList '-u main.py' `
        -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logDir "bridge.$stamp.out.log") -RedirectStandardError $bridgeLog
    $healthy = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if ($bridge.HasExited) { throw "Python bridge exited. Read $bridgeLog" }
        try {
            $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health' -TimeoutSec 1
            if ($health.ok -eq $true -and $null -ne $health.mt5Connected) { $healthy = $true; break }
        } catch { }
        Start-Sleep -Milliseconds 500
    }
    if (-not $healthy) { throw "Bridge did not answer /health. Read $bridgeLog" }
    if (-not $health.mt5Connected) { Write-Warning 'Bridge is running, but MT5 is disconnected. Check the terminal login.' }

    # Free Quick Tunnel: no account, domain or tunnel token required.
    $tunnel = Start-Process -FilePath $tunnelCommand.Source `
        -ArgumentList 'tunnel --url http://127.0.0.1:8000 --no-autoupdate' `
        -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logDir "cloudflared.$stamp.out.log") -RedirectStandardError $tunnelLog
    Write-Host 'Bridge: http://127.0.0.1:8000/health'
    Write-Host "Logs: $logDir"
    Write-Host 'Waiting for the free tunnel URL. Keep this window open; Ctrl+C stops both child processes.'
    $urlPrinted = $false
    while ($true) {
        if ($bridge.HasExited) { throw "Python bridge exited. Read $bridgeLog" }
        if ($tunnel.HasExited) { throw "Cloudflare Tunnel exited. Read $tunnelLog" }
        if (-not $urlPrinted -and (Test-Path -LiteralPath $tunnelLog)) {
            $content = Get-Content -LiteralPath $tunnelLog -Raw
            if ($content -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
                Write-Host "Tunnel: $($Matches[0]) (changes each restart)"
                $urlPrinted = $true
            }
        }
        Start-Sleep -Seconds 1
    }
} finally {
    # Never stop unrelated listeners, terminals, or tunnels.
    foreach ($child in @($tunnel, $bridge)) {
        if ($child -and -not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
    }
    if ($owned) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
