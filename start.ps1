$ErrorActionPreference="Stop"
Set-Location $PSScriptRoot
& .\db.ps1
cargo build
if($LASTEXITCODE){throw 'Rust build failed'}
& .\target\debug\luna.exe