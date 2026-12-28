# The loading page sends people on Windows to the USB driver that is part of Windows, by the names Device Manager
# shows. This checks those names on a real Windows machine, and the one setting without which Chrome cannot find a
# board that Windows treats as several devices in one: an interface id of its own.
$ErrorActionPreference = 'Stop'
$inf = Get-Content "$env:SystemRoot\INF\winusb.inf"
Write-Host ((Get-CimInstance Win32_OperatingSystem).Caption)
Write-Host '--- winusb.inf, without its comments'
$inf | Where-Object { $_ -match '\S' -and $_ -notmatch '^\s*;' } | ForEach-Object { Write-Host $_ }
$text = $inf -join "`n"
function Section($name) { if ($text -match ('(?ims)^\[' + [regex]::Escape($name) + '\]\s*$(.*?)(?=^\[|\z)')) { $Matches[1] } else { '' } }
Add-Type -Namespace Win -Name Text -MemberDefinition '[DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] public static extern int SHLoadIndirectString(string source, System.Text.StringBuilder text, int size, System.IntPtr reserved);'
$words = New-Object System.Text.StringBuilder 260
[void][Win.Text]::SHLoadIndirectString((Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{88bae032-5a81-49f0-bc3d-a4ff138216d6}').ClassDesc, $words, 260, [IntPtr]::Zero)
Write-Host "--- its class: $words"
$want = [ordered]@{
  'the class is Universal Serial Bus devices' = "$words" -eq 'Universal Serial Bus devices'
  'its maker is WinUsb Device' = $text -match '(?m)^Generic\.Mfg\s*=\s*"WinUsb Device"'
  'it has an entry ADB Device' = $text -match '(?m)^USB\\MS_COMP_ADB\.DeviceDesc\s*=\s*"ADB Device"'
  'ADB Device runs on the WinUSB service' = (Section 'ADB.NT.Services') -match 'WINUSB\.NT\.Services'
  'ADB Device gives an interface id' = (Section 'ADB.NT.HW') -match 'ADB\.HW\.AddReg' -and (Section 'ADB.HW.AddReg') -match 'DeviceInterfaceGUIDs'
}
$bad = 0
foreach ($k in $want.Keys) { Write-Host "$k`: $($want[$k])"; if (-not $want[$k]) { $bad++ } }
if ($bad) { throw "$bad of the page's words do not hold on this Windows" }
