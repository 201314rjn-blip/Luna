$ErrorActionPreference="Stop"
Set-Location $PSScriptRoot
& .\db.ps1
cargo build
if($LASTEXITCODE){throw 'Rust build failed'}
# Local opt-in. Resolve the adapter again on every start in case DHCP changed.
$env:LUNA_WIFI = $null
if (Test-Path -LiteralPath '.runtime/wifi.json') {
    try {
        $wifi = Get-Content -Raw -Encoding UTF8 '.runtime/wifi.json' | ConvertFrom-Json
        $profile = Get-NetConnectionProfile -InterfaceAlias $wifi.adapter -ErrorAction Stop |
            Where-Object { $_.Name -ceq $wifi.profile }
        if ($profile) {
            $address = Get-NetIPAddress -InterfaceIndex $profile.InterfaceIndex -AddressFamily IPv4 -AddressState Preferred |
                Where-Object { -not $_.SkipAsSource } | Select-Object -First 1
            if ($address) {
                $env:LUNA_WIFI = "$($address.IPAddress)/$($address.PrefixLength)"
            }
        }
    } catch {
        Write-Warning 'Wi-Fi profile unavailable. Luna will use localhost only.'
    }
}
& .\target\debug\luna.exe
