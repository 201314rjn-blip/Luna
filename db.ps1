param([switch]$Stop)
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$bin="$PSScriptRoot\node_modules\@embedded-postgres\windows-x64\native\bin"
$data="$PSScriptRoot\.runtime\db"
if($Stop){ & "$bin\pg_ctl.exe" -D $data stop -m fast; exit $LASTEXITCODE }
if(!(Test-Path "$bin\initdb.exe")) {npm.cmd ci --ignore-scripts; if($LASTEXITCODE){throw "npm ci failed"}}
if(!(Test-Path .runtime)){
 New-Item -ItemType Directory .runtime | Out-Null
 icacls .runtime /inheritance:r /grant:r "$([Security.Principal.WindowsIdentity]::GetCurrent().Name):(OI)(CI)F" | Out-Null
 if($LASTEXITCODE){throw "ACL failed"}
}
if(!(Test-Path "$data\PG_VERSION")){
 [IO.File]::WriteAllText("$PSScriptRoot\.runtime\key",([guid]::NewGuid().ToString("N")+[guid]::NewGuid().ToString("N")))
 & "$bin\initdb.exe" -D $data -U luna -A scram-sha-256 --pwfile=.runtime/key --locale=C -E UTF8
 if($LASTEXITCODE){throw "initdb failed"}
}
& "$bin\pg_ctl.exe" status -D $data | Out-Null
if($LASTEXITCODE){
 & "$bin\pg_ctl.exe" start -D $data -o "-p 15432 -h 127.0.0.1" -l "$PSScriptRoot\.runtime\postgres.log" -w
 if($LASTEXITCODE){throw "PostgreSQL failed"}
}
