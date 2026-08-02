$ErrorActionPreference = 'Stop'
$port = 4173
$url = "http://localhost:$port"
$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) { $python = Get-Command py -ErrorAction SilentlyContinue }
if (-not $python) {
  Write-Error 'Python is required to start the local app. Install Python 3, then run this file again.'
}
Write-Host "Starting Plutus at $url"
Start-Process $url
& $python.Source -m http.server $port --bind 127.0.0.1 --directory $PSScriptRoot
