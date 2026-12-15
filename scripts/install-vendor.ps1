param([string]$Python = 'python')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
& $Python -m pip install --upgrade --target (Join-Path $root 'vendor') -r (Join-Path $root 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw "pip install failed ($LASTEXITCODE)" }
Write-Host 'vendor dependencies reinstalled.'
