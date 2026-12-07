#requires -Version 5.1
# Compatibility entry point for older shortcuts/tasks; use start_bridge.ps1 directly.
& (Join-Path $PSScriptRoot 'start_bridge.ps1') @args
