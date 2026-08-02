$ErrorActionPreference = 'Stop'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  $runtimeRoot = Join-Path $env:USERPROFILE '.cache\codex-runtimes'
  if (Test-Path -LiteralPath $runtimeRoot) {
    $node = Get-ChildItem -LiteralPath $runtimeRoot -Recurse -Filter 'node.exe' -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -like '*\dependencies\node\bin\node.exe' } |
      Select-Object -First 1
  }
}
if (-not $node) {
  Write-Error 'Node.js is required to run the Plutus evals. Install the current Node.js LTS release, then run this file again.'
}
$tests = Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'tests') -Filter '*.test.js' | Sort-Object Name
Write-Host "Running $($tests.Count) Plutus evaluation files..."
$nodePath = if ($node.Source) { $node.Source } else { $node.FullName }
& $nodePath --test $tests.FullName
exit $LASTEXITCODE
