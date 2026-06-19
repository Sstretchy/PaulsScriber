$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$pm2Cmd = Join-Path $projectRoot 'node_modules\.bin\pm2.cmd'
$env:PM2_HOME = Join-Path $projectRoot '.pm2'

Set-Location $projectRoot

& $pm2Cmd stop cock-size-bot
& $pm2Cmd stop telegram-whisper-local-bot
& $pm2Cmd save

Write-Host 'Both bots have been stopped and PM2 state was saved.'
