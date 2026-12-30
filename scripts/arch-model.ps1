# Use a local development runtime when available, without changing system PATH.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root '.dev-runtime\node_modules\node-win-x64\bin\node.exe'
if (-not (Test-Path -LiteralPath $runtime)) { $runtime = 'node' }
$cli = Join-Path $root 'dist\cli.js'
if (-not (Test-Path -LiteralPath $cli)) { throw 'Run pnpm install and pnpm build before launching Arch Model.' }
& $runtime $cli @args
exit $LASTEXITCODE
