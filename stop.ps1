$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$server=Get-Process -Name luna -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$PSScriptRoot\target\debug\luna.exe" }
if($server){
 $tasks=Invoke-RestMethod 'http://127.0.0.1:3780/api/busy'
 if($tasks){throw 'Tasks running. Wait for completion before shutdown.'}
 $server | Stop-Process
}
& .\db.ps1 -Stop