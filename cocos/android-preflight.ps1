# Read-only Windows host and project preflight; never reads signing material.
[CmdletBinding()]
param(
    [string]$Creator = $env:COCOS_CREATOR,
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$SdkRoot = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }),
    [string]$NdkRoot = $env:NDK_ROOT,
    [ValidateRange(1, 99)][int]$CompileApi = 36,
    [string]$BuildTools = '36.0.0'
)

$ErrorActionPreference = 'Stop'
$failed = $false
function Test-File([string]$Label, [string]$Root, [string]$RelativePath) {
    if ($Root -and (Test-Path -LiteralPath (Join-Path $Root $RelativePath) -PathType Leaf)) {
        Write-Host "OK    $Label"
    } else {
        Write-Host "MISS  $Label"
        $script:failed = $true
    }
}

$project = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json
$version = $project.creator.version
if ($Creator -and (Test-Path -LiteralPath $Creator -PathType Leaf)) {
    $file = Get-Item -LiteralPath $Creator
    $reported = $file.VersionInfo.ProductVersion
    if ($file.Name -ne 'CocosCreator.exe') {
        Write-Host 'MISS  -Creator must point to CocosCreator.exe'
        $failed = $true
    } elseif ($reported -match "^$([regex]::Escape($version))(?:\.0)?$") {
        Write-Host "OK    Cocos Creator $version"
    } else {
        Write-Host "CHECK CocosCreator.exe found; confirm $version in Creator About (file ProductVersion: $reported)"
    }
} else {
    Write-Host "MISS  Cocos Creator $version (-Creator or COCOS_CREATOR)"
    $failed = $true
}

Test-File 'Startup scene (assets/Game.scene)' $PSScriptRoot 'assets/Game.scene'
Test-File 'Startup scene metadata (assets/Game.scene.meta)' $PSScriptRoot 'assets/Game.scene.meta'
Test-File 'Startup component metadata (TrialBootstrap.ts.meta)' $PSScriptRoot 'assets/scripts/TrialBootstrap.ts.meta'
$bundlePath = Join-Path $PSScriptRoot 'assets/scripts/shared.generated.js'
Test-File 'Generated gameplay module (npm run build:cocos-shared)' $PSScriptRoot 'assets/scripts/shared.generated.js'
if (Test-Path -LiteralPath $bundlePath -PathType Leaf) {
    $bundleTime = (Get-Item -LiteralPath $bundlePath).LastWriteTimeUtc
    $inputs = @('shared-entry.mjs', 'combat.mjs', 'spells.mjs', 'breakthroughs.mjs', 'campaign-director.mjs', '..\game-rules.js', '..\actor-motion.js')
    $newer = $inputs | Where-Object { (Get-Item -LiteralPath (Join-Path $PSScriptRoot $_)).LastWriteTimeUtc -gt $bundleTime }
    if ($newer) {
        Write-Host 'MISS  Stale gameplay module; run npm run build:cocos-shared'
        $failed = $true
    }
}
Test-File 'JDK compiler (-JavaHome or JAVA_HOME)' $JavaHome 'bin/javac.exe'
if ($JavaHome -and (Test-Path -LiteralPath (Join-Path $JavaHome 'bin/java.exe') -PathType Leaf)) {
    $javaVersion = & (Join-Path $JavaHome 'bin/java.exe') --version
    if ($LASTEXITCODE -eq 0 -and ($javaVersion -join "`n") -match '(?m)^(?:openjdk|java) 17(?:\.|\s|$)') {
        Write-Host 'OK    JDK 17 runtime'
    } else {
        Write-Host 'MISS  JDK 17 runtime (java --version did not confirm Java 17)'
        $failed = $true
    }
} else {
    Write-Host 'MISS  JDK 17 runtime executable'
    $failed = $true
}

Test-File "SDK platform android-$CompileApi (-SdkRoot or ANDROID_HOME)" $SdkRoot "platforms/android-$CompileApi/android.jar"
Test-File "Build Tools $BuildTools (aapt2)" $SdkRoot "build-tools/$BuildTools/aapt2.exe"
Test-File "Build Tools $BuildTools (apksigner)" $SdkRoot "build-tools/$BuildTools/lib/apksigner.jar"
Test-File "Build Tools $BuildTools (zipalign)" $SdkRoot "build-tools/$BuildTools/zipalign.exe"
Test-File 'CMake 3.22.1' $SdkRoot 'cmake/3.22.1/bin/cmake.exe'
Test-File 'CMake 3.22.1 (Ninja)' $SdkRoot 'cmake/3.22.1/bin/ninja.exe'
Test-File 'Selected Android NDK (-NdkRoot or NDK_ROOT)' $NdkRoot 'source.properties'
Test-File 'Selected NDK Windows host compiler' $NdkRoot 'toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe'
Test-File 'Selected NDK ELF inspector' $NdkRoot 'toolchains/llvm/prebuilt/windows-x86_64/bin/llvm-readelf.exe'
Test-File 'Platform Tools (adb)' $SdkRoot 'platform-tools/adb.exe'

if ($failed) { exit 1 }
Write-Host 'Host and input checks passed. Creator import/Build/Make, signing, and device testing are separate gates.'
exit 0
