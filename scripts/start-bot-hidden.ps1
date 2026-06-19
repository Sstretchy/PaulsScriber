$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$logsDir = Join-Path $projectRoot 'logs'
$startupLog = Join-Path $logsDir 'startup.log'
$pm2Cmd = Join-Path $projectRoot 'node_modules\.bin\pm2.cmd'
$env:PM2_HOME = Join-Path $projectRoot '.pm2'

New-Item -ItemType Directory -Force -Path $logsDir | Out-Null
New-Item -ItemType Directory -Force -Path $env:PM2_HOME | Out-Null
Set-Location $projectRoot

"[$(Get-Date -Format s)] Starting bot bootstrap" | Out-File -FilePath $startupLog -Append -Encoding utf8

& npm.cmd run build *>> $startupLog
& $pm2Cmd startOrRestart (Join-Path $projectRoot 'ecosystem.config.cjs') --update-env *>> $startupLog
& $pm2Cmd save *>> $startupLog

"[$(Get-Date -Format s)] Bot bootstrap completed" | Out-File -FilePath $startupLog -Append -Encoding utf8
