# Authenticode-sign one file (called by `tauri build` via bundle.windows.signCommand, and by
# stage-bridge.mjs for ExcelBridge.exe). Does nothing when no certificate is configured, so local
# release builds still work unsigned.
#
# Configure one of:
#   SMARTDOCK_SIGN_PFX (path or base64 of a .pfx) + SMARTDOCK_SIGN_PFX_PASSWORD
#   SMARTDOCK_SIGN_THUMBPRINT (a certificate already in the user's or machine's store, e.g. an
#                              EV/HSM token or Azure Trusted Signing's dlib-backed cert)
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = 'Stop'

$timestamp = if ($env:SMARTDOCK_SIGN_TIMESTAMP) { $env:SMARTDOCK_SIGN_TIMESTAMP } else { 'http://timestamp.digicert.com' }
$pfx = $env:SMARTDOCK_SIGN_PFX
$thumb = $env:SMARTDOCK_SIGN_THUMBPRINT
if (-not $pfx -and -not $thumb) {
  Write-Host "sign.ps1: no certificate configured, leaving $File unsigned"
  exit 0
}

$signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction SilentlyContinue |
  Sort-Object FullName -Descending | Select-Object -First 1
if (-not $signtool) { throw 'signtool.exe not found (install the Windows 10/11 SDK).' }

$args = @('sign', '/fd', 'SHA256', '/tr', $timestamp, '/td', 'SHA256', '/d', 'Smart Dock')
$tmp = $null
if ($thumb) {
  $args += @('/sha1', $thumb)
} else {
  if (-not (Test-Path $pfx)) {
    $tmp = Join-Path ([IO.Path]::GetTempPath()) "smartdock-sign-$PID.pfx"
    [IO.File]::WriteAllBytes($tmp, [Convert]::FromBase64String($pfx))
    $pfx = $tmp
  }
  $args += @('/f', $pfx)
  if ($env:SMARTDOCK_SIGN_PFX_PASSWORD) { $args += @('/p', $env:SMARTDOCK_SIGN_PFX_PASSWORD) }
}
try {
  & $signtool.FullName @args $File
  if ($LASTEXITCODE -ne 0) { throw "signtool failed ($LASTEXITCODE) for $File" }
} finally {
  if ($tmp) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
}
