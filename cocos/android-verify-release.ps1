[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Apk,
    [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$')][string]$ApplicationId,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CertificateSha256,
    [Parameter(Mandatory)][ValidateRange(1, 2100000000)][int]$VersionCode,
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$')][string]$VersionName,
    [ValidateRange(1, 99)][int]$TargetSdk = 36,
    [Parameter(Mandatory)][ValidateRange(1, 99)][int]$MinSdk,
    [string]$NdkRoot = $env:NDK_ROOT,
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$SdkRoot = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT })
)

$ErrorActionPreference = 'Stop'
if ($ApplicationId -like 'com.example.*') { throw 'A test application ID cannot pass release verification.' }
if (!$JavaHome -or !$SdkRoot -or !$NdkRoot) { throw 'Set JavaHome, SdkRoot and NdkRoot or their environment variables.' }
. (Join-Path $PSScriptRoot 'android-check-elf.ps1')
$file = (Resolve-Path -LiteralPath $Apk).Path
$tools = Join-Path $SdkRoot 'build-tools\36.0.0'
$meta = & (Join-Path $tools 'aapt2.exe') dump badging $file
$identity = "^package: name='$([regex]::Escape($ApplicationId))' versionCode='$VersionCode' versionName='$([regex]::Escape($VersionName))'"
if ($LASTEXITCODE -or !($meta -match $identity) -or !($meta -match "^targetSdkVersion:'$TargetSdk'") -or
    !($meta -match "^(?:minSdkVersion|sdkVersion):'$MinSdk'$") -or ($meta -match '^application-debuggable') -or
    !($meta -match "^native-code: 'arm64-v8a'$")) {
    throw 'APK package identity, version, SDK levels, ARM64 ABI, or debuggable flag does not match the release inputs.'
}
& (Join-Path $tools 'zipalign.exe') -c -P 16 4 $file
if ($LASTEXITCODE) { throw 'APK ZIP alignment failed.' }
$verify = & (Join-Path $JavaHome 'bin\java.exe') -jar (Join-Path $tools 'lib\apksigner.jar') verify --verbose --print-certs $file 2>&1
if ($LASTEXITCODE) { throw 'APK signature does not verify.' }
if (!($verify -match '^Verified using v[23] scheme .*: true$')) { throw 'The APK lacks a verified v2 or v3 APK signature.' }
if ($verify -match '^Signer #\d+ certificate DN:.*\bCN=Android Debug\b') { throw 'Debug signing certificates are not allowed.' }
$digests = @(foreach ($line in $verify) {
    if ($line -match '^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]{64})$') { $Matches[1] }
})
if ($digests.Count -ne 1 -or $digests[0] -ine $CertificateSha256) { throw 'The APK signer does not match the approved certificate.' }
Assert-AndroidElfAlignment -Apk $file -NdkRoot $NdkRoot
Get-FileHash -LiteralPath $file -Algorithm SHA256 | Format-List Hash,Path
Write-Host 'APK identity, v2/v3 signature and 16 KiB ZIP/ELF alignment verified. Device and store checks are separate.'
