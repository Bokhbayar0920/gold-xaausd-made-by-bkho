#requires -Version 5.1
# In-process command doubles: never start Python, MT5, or cloudflared and never open a tunnel.
$ErrorActionPreference = 'Stop'
$global:BridgeTestDirectory = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $global:BridgeTestDirectory 'start_bridge.ps1'
$global:BridgeTestScenario = ''
$global:BridgeTestStarted = @()
$global:BridgeTestStopped = @()
$global:BridgeTestHealthProbes = 0

function Assert-True($condition, $message) {
    if (-not $condition) { throw "FAILED: $message" }
}
function Test-Path { param($LiteralPath) return $false }
function Get-Process {
    [CmdletBinding()] param($Name)
    if ($global:BridgeTestScenario -ne 'no-mt5') { [pscustomobject]@{ Id = 123; Path = 'synthetic-terminal.exe' } }
}
function Get-Command {
    [CmdletBinding()] param($Name, $CommandType)
    if ($Name -eq 'python-double') { return [pscustomobject]@{ Source = 'Invoke-PythonDouble' } }
    if ($Name -eq 'cloudflared-double' -and $global:BridgeTestScenario -ne 'no-cloudflared') {
        return [pscustomobject]@{ Source = 'cloudflared-double' }
    }
}
function Invoke-PythonDouble { param($c, $imports) $global:LASTEXITCODE = 0 }
function Get-NetTCPConnection {
    [CmdletBinding()] param($LocalPort, $State)
    if ($global:BridgeTestScenario -eq 'busy-port') { [pscustomobject]@{ OwningProcess = 987 } }
}
function New-Item { param($ItemType, [switch]$Force, $Path) }
function Invoke-RestMethod {
    param($Uri, $TimeoutSec)
    Assert-True ($Uri -eq 'http://127.0.0.1:8000/health') 'launcher must probe /health on 8000'
    $global:BridgeTestHealthProbes++
    return [pscustomobject]@{ ok = $true; mt5Connected = $true }
}
function Start-Process {
    param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, [switch]$PassThru,
          $RedirectStandardOutput, $RedirectStandardError)
    Assert-True ($WindowStyle -eq 'Hidden') 'child windows must be hidden'
    Assert-True ($WorkingDirectory -eq $global:BridgeTestDirectory) 'working directory must be portable'
    Assert-True ($env:BRIDGE_PORT -eq '8000' -and $env:BRIDGE_HOST -eq '127.0.0.1') 'launcher must enforce loopback:8000'
    $global:BridgeTestStarted += [pscustomobject]@{ File = $FilePath; Arguments = $ArgumentList }
    $child = [pscustomobject]@{ Name = $FilePath; HasExited = ($FilePath -eq 'cloudflared-double') }
    $child | Add-Member -MemberType ScriptMethod -Name Kill -Value { $global:BridgeTestStopped += $this.Name }
    $child | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value { }
    return $child
}

$env:BRIDGE_TOKEN = 'synthetic-launcher-token'
$env:MT5_PATH = ''
$env:BRIDGE_SSL_CERTFILE = ''
$env:BRIDGE_SSL_KEYFILE = ''

foreach ($case in @(
    @{ Name = 'no-mt5'; Error = 'MetaTrader 5 is not running'; Starts = 0 },
    @{ Name = 'no-cloudflared'; Error = 'cloudflared was not found'; Starts = 0 },
    @{ Name = 'busy-port'; Error = 'Port 8000 is already in use'; Starts = 0 },
    @{ Name = 'startup'; Error = 'Cloudflare Tunnel exited'; Starts = 2 }
)) {
    $global:BridgeTestScenario = $case.Name
    $global:BridgeTestStarted = @()
    $global:BridgeTestStopped = @()
    $caught = ''
    try { & $launcher -PythonExe 'python-double' -CloudflaredExe 'cloudflared-double' }
    catch { $caught = $_.Exception.Message }
    Assert-True ($caught.Contains($case.Error)) "scenario $($case.Name) should report its expected error: $caught"
    Assert-True ($global:BridgeTestStarted.Count -eq $case.Starts) "scenario $($case.Name) started unexpected processes"
    if ($case.Name -eq 'startup') {
        Assert-True ($global:BridgeTestHealthProbes -eq 1) 'health must pass before the tunnel starts'
        Assert-True ($global:BridgeTestStarted[0].Arguments -eq '-u main.py') 'Python must run main.py'
        Assert-True ($global:BridgeTestStarted[1].Arguments -eq 'tunnel --url http://127.0.0.1:8000 --no-autoupdate') 'tunnel arguments'
        Assert-True ($global:BridgeTestStopped.Count -eq 1 -and $global:BridgeTestStopped[0] -eq 'Invoke-PythonDouble') 'cleanup must stop only the owned running bridge'
    }
    Write-Output "PASS: $($case.Name)"
}
