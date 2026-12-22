# Sign NIU Engine release binaries with the owner's self-signed code-signing
# certificate (CN=Nishad Islam Utso, CurrentUser\My store).
#
# Usage (from engine\):
#   powershell -ExecutionPolicy Bypass -File tools\sign_release.ps1
#
# Signs, when present:
#   target\x86_64-pc-windows-msvc\release\niu-core.exe
#   plugins\example-native\plugin.dll
#   niu-shell\dist\win-unpacked\NIU Engine.exe
#   niu-shell\dist\win-unpacked\resources\{Chrono_core,Chrono_dem}.dll
#   niu-shell\dist\NIU Engine Setup *.exe
#
# NOTE: self-signed — Windows shows the publisher name but warns
# "unknown publisher" until a user trusts certs\NishadIslamUtso.cer
# (or a purchased code-signing certificate is used instead).
# The private key never leaves the CurrentUser certificate store.

$ErrorActionPreference = 'Stop'
$engineRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

$cert = Get-ChildItem Cert:\CurrentUser\My |
    Where-Object { $_.Subject -eq 'CN=Nishad Islam Utso' -and $_.HasPrivateKey } |
    Select-Object -First 1
if (-not $cert) {
    throw 'Signing certificate CN=Nishad Islam Utso not found in CurrentUser\My. Create it first (see docs/SECURITY.md).'
}
$thumb = $cert.Thumbprint
Write-Host "Signing with: $($cert.Subject) [$thumb]"

$signtool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe' |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
if (-not $signtool) { throw 'signtool.exe not found (install Windows 10/11 SDK).' }

$targets = @(
    (Join-Path $engineRoot 'target\x86_64-pc-windows-msvc\release\niu-core.exe'),
    (Join-Path $engineRoot 'plugins\example-native\plugin.dll'),
    (Join-Path $engineRoot 'niu-shell\dist\win-unpacked\NIU Engine.exe'),
    (Join-Path $engineRoot 'niu-shell\dist\win-unpacked\resources\Chrono_core.dll'),
    (Join-Path $engineRoot 'niu-shell\dist\win-unpacked\resources\Chrono_dem.dll')
)
$targets += Get-ChildItem (Join-Path $engineRoot 'niu-shell\dist\NIU Engine Setup *.exe') -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty FullName

foreach ($f in $targets) {
    if (-not (Test-Path $f)) {
        Write-Host "skip (missing): $f"
        continue
    }
    Write-Host "signing: $f"
    & $signtool sign /fd SHA256 /sha1 $thumb /d 'NIU Engine' /t 'http://timestamp.digicert.com' $f
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'timestamp attempt failed; retrying without timestamp...'
        & $signtool sign /fd SHA256 /sha1 $thumb /d 'NIU Engine' $f
        if ($LASTEXITCODE -ne 0) { throw "signtool failed for $f" }
    }
    $sig = Get-AuthenticodeSignature $f
    Write-Host ("  signer: " + $sig.SignerCertificate.Subject + " status: " + $sig.Status)
}
Write-Host 'SIGNRelease complete.'
