# The loading page sends people on Windows to the USB driver that is part of Windows, by the names Device Manager
# shows. This checks those names on a real Windows machine, and the one setting without which Chrome cannot find a
# board that Windows treats as several devices in one: an interface id of its own.
$ErrorActionPreference = 'Stop'
$inf = Get-Content "$env:SystemRoot\INF\winusb.inf"
Write-Host ((Get-CimInstance Win32_OperatingSystem).Caption)
Write-Host '--- winusb.inf, without its comments'
$inf | Where-Object { $_ -match '\S' -and $_ -notmatch '^\s*;' } | ForEach-Object { Write-Host $_ }
$text = $inf -join "`n"
$class = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{88bae032-5a81-49f0-bc3d-a4ff138216d6}')
Write-Host '--- its class'; $class | Format-List | Out-String | Write-Host
$sig = Get-AuthenticodeSignature "$env:SystemRoot\System32\drivers\winusb.sys"
Write-Host "winusb.sys: $($sig.Status), $($sig.SignerCertificate.Subject)"
$want = [ordered]@{
  'the class Universal Serial Bus devices' = ($class.'(default)' -eq 'Universal Serial Bus devices') -or ("$($class.ClassDesc)" -match 'Universal Serial Bus devices|usb\.inf|winusb\.inf')
  'the entry WinUsb Device' = $text -match '(?i)"WinUsb Device"'
  'an interface id' = $text -match '(?im)^\s*HKR\s*,\s*,\s*"?DeviceInterfaceGUIDs"?\s*,'
}
$bad = 0
foreach ($k in $want.Keys) { Write-Host "$k`: $($want[$k])"; if (-not $want[$k]) { $bad++ } }
if ($bad) { throw "$bad of the page's words do not hold on this Windows" }
