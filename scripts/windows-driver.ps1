# Runs, on Windows, the driver scripts the loading page hands out, and checks that Windows took each driver.
# On a person's computer Windows asks whether to trust Arduino; a build machine has nobody to ask, so its signature
# is checked and trusted here first, on that machine only.
$ErrorActionPreference = 'Stop'
$out = Join-Path $env:RUNNER_TEMP 'drivers'
New-Item -ItemType Directory -Force $out | Out-Null
npx esbuild server/src/loader.ts --bundle --platform=node --format=cjs --outfile="$out/loader.cjs"
node -e "const l=require(process.argv[1]+'/loader.cjs'),fs=require('fs');for(const [id,d] of Object.entries(l.WINDOWS_DRIVERS))fs.writeFileSync(process.argv[1]+'/'+d.file+'.cmd',l.driverScript(+id))" $out
$base = 'https://raw.githubusercontent.com/arduino/ArduinoCore-mbed/4.4.1/drivers'
$failed = 0
foreach ($cmd in Get-ChildItem "$out/*.cmd") {
  $name = $cmd.BaseName
  Invoke-WebRequest "$base/$name.cat" -OutFile "$out/$name.cat" -MaximumRetryCount 6 -RetryIntervalSec 3
  $sig = Get-AuthenticodeSignature "$out/$name.cat"
  Write-Host "$name.cat: $($sig.Status), signed by $($sig.SignerCertificate.Subject)"
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O=Arduino (SA|AG)') { $failed++; continue }
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('TrustedPublisher', 'LocalMachine')
  $store.Open('ReadWrite'); $store.Add($sig.SignerCertificate); $store.Close()
  cmd /c "`"$($cmd.FullName)`" /quiet"
  $code = $LASTEXITCODE
  $listed = (pnputil /enum-drivers | Out-String) -match "$name.inf"
  Write-Host "${name}: script ended with $code; Windows lists the driver: $listed"
  if ($code -ne 0 -or -not $listed) { $failed++ }
}
if ($failed) { throw "$failed driver script(s) did not work" }
