[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$')][string]$ApplicationId,
    [ValidateRange(1, 2100000000)][int]$VersionCode = 1,
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$')][string]$VersionName = '1.0',
    [string]$Creator = $env:COCOS_CREATOR,
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$SdkRoot = $env:ANDROID_HOME,
    [string]$NdkRoot = $env:NDK_ROOT
)

$ErrorActionPreference = 'Stop'
if (!$Creator -or !$JavaHome -or !$SdkRoot -or !$NdkRoot) {
    throw 'Set Creator, JavaHome, SdkRoot, and NdkRoot (or their corresponding environment variables).'
}
$creatorPath = (Resolve-Path -LiteralPath $Creator).Path
$javaPath = (Resolve-Path -LiteralPath $JavaHome).Path
$sdkPath = (Resolve-Path -LiteralPath $SdkRoot).Path
$ndkPath = (Resolve-Path -LiteralPath $NdkRoot).Path
$project = $PSScriptRoot
$local = Join-Path $project 'local'
$build = Join-Path $project ('build\unsigned-' + [Guid]::NewGuid().ToString('N'))
$output = Split-Path -Leaf $build
New-Item -ItemType Directory -Force $local | Out-Null
$config = Join-Path $local "$output.json"
$scene = Get-Content -LiteralPath (Join-Path $project 'assets\Game.scene.meta') -Raw | ConvertFrom-Json
@{
    platform = 'android'; outputName = $output; startScene = $scene.uuid; debug = $false
    logDest = Join-Path $local "$output.log"
    packages = @{ android = @{
        packageName = $ApplicationId; apiLevel = 36; useDebugKeystore = $false
        isSoFileCompressed = $false; appABIs = @('arm64-v8a')
        orientation = @{ landscapeLeft = $true; landscapeRight = $true; portrait = $false; upsideDown = $false }
        sdkPath = $sdkPath; ndkPath = $ndkPath; javaHome = $javaPath
        javaPath = Join-Path $javaPath 'bin\java.exe'
    } }
} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $config

Push-Location (Split-Path -Parent $project)
try {
    npm run test:cocos-shared
    if ($LASTEXITCODE) { throw 'Shared-module build or verification failed.' }
    & (Join-Path $project 'android-preflight.ps1') -Creator $creatorPath -JavaHome $javaPath -SdkRoot $sdkPath -NdkRoot $ndkPath
    if ($LASTEXITCODE) { throw 'Android preflight failed.' }
} finally { Pop-Location }

$arg = "--project `"$project`" --build `"platform=android;configPath=$config`""
$proc = Start-Process -FilePath $creatorPath -ArgumentList $arg -WorkingDirectory (Split-Path -Parent $creatorPath) -Wait -PassThru
if ($proc.ExitCode -ne 36) { throw "Creator export failed (exit $($proc.ExitCode)); see $output.log in the local build folder." }

$gradleDir = Join-Path $build 'proj'
$gradleProps = Join-Path $gradleDir 'gradle.properties'
$gradleHome = if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { Join-Path $HOME '.gradle' }
$userGradleProps = Join-Path $gradleHome 'gradle.properties'
$signingPattern = '^\s*(?:systemProp\.org\.gradle\.project\.)?RELEASE_(STORE|KEY)_'
if ((Select-String -LiteralPath $gradleProps -Pattern $signingPattern -Quiet) -or
    ((Test-Path -LiteralPath $userGradleProps) -and (Select-String -LiteralPath $userGradleProps -Pattern $signingPattern -Quiet)) -or
    (Get-ChildItem Env: | Where-Object Name -Match '^ORG_GRADLE_PROJECT_RELEASE_(STORE|KEY)_') -or
    ((@($env:JAVA_TOOL_OPTIONS, $env:JDK_JAVA_OPTIONS, $env:_JAVA_OPTIONS, $env:JAVA_OPTS, $env:GRADLE_OPTS) -join ' ') -match '(?:org\.gradle\.project\.|-P)RELEASE_(STORE|KEY)_')) {
    throw 'Refusing to build an unsigned artifact with signing properties present.'
}
$appGradle = Join-Path $project 'native\engine\android\app\build.gradle'
$original = [IO.File]::ReadAllText($appGradle)
$oldArg = '"-DANDROID_ARM_NEON=TRUE"'
$pageArg = '"-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON"'
if (!$original.Contains($pageArg) -and !$original.Contains($oldArg)) {
    throw 'Generated Android template does not match the Creator 3.8.8 native build setup.'
}
$env:ANDROID_HOME = $sdkPath
$env:ANDROID_SDK_ROOT = $sdkPath
$env:JAVA_HOME = $javaPath
$codeLine = '(?m)^([ \t]*versionCode[ \t]+)\d+([ \t]*\r?)$'
$nameLine = '(?m)^([ \t]*versionName[ \t]+)"[^"\r\n]+"([ \t]*\r?)$'
if ([regex]::Matches($original, $codeLine).Count -ne 1 -or [regex]::Matches($original, $nameLine).Count -ne 1) {
    throw 'Could not locate unique Android version fields in the generated template.'
}
$patched = [regex]::Replace($original, $codeLine, { param($m) $m.Groups[1].Value + $VersionCode + $m.Groups[2].Value })
$patched = [regex]::Replace($patched, $nameLine, { param($m) $m.Groups[1].Value + '"' + $VersionName + '"' + $m.Groups[2].Value })
if (!$original.Contains($pageArg)) { $patched = $patched.Replace($oldArg, "$oldArg, $pageArg") }
Push-Location $gradleDir
try {
    [IO.File]::WriteAllText($appGradle, $patched)
    & .\gradlew.bat assembleRelease '-PPROP_TARGET_SDK_VERSION=36' '-PPROP_ENABLE_COMPRESS_SO=false' --no-daemon --max-workers=4 --console=plain
    if ($LASTEXITCODE) { throw 'Gradle assembleRelease failed.' }
} finally {
    [IO.File]::WriteAllText($appGradle, $original)
    Pop-Location
}

$files = @(Get-ChildItem -LiteralPath $gradleDir -Recurse -Filter '*-release-unsigned.apk' -File)
if ($files.Count -ne 1) { throw 'Expected one unsigned release APK in the fresh build directory.' }
$apk = $files[0].FullName
$tools = Join-Path $sdkPath 'build-tools\36.0.0'
$badging = & (Join-Path $tools 'aapt2.exe') dump badging $apk
if ($LASTEXITCODE -or !($badging -match "^package: name='$([regex]::Escape($ApplicationId))'") -or
    !($badging -match "^package:.* versionCode='$VersionCode' versionName='$([regex]::Escape($VersionName))'") -or
    !($badging -match "^targetSdkVersion:'36'") -or ($badging -match '^application-debuggable')) {
    throw 'APK manifest does not match the unsigned release inputs.'
}
& (Join-Path $tools 'zipalign.exe') -c -P 16 4 $apk
if ($LASTEXITCODE) { throw 'APK ZIP alignment failed.' }
$readElf = Join-Path $ndkPath 'toolchains\llvm\prebuilt\windows-x86_64\bin\llvm-readelf.exe'
$archive = [IO.Compression.ZipFile]::OpenRead($apk)
$tempLib = New-TemporaryFile
try {
    $libs = @($archive.Entries | Where-Object FullName -Match '^lib/arm64-v8a/[^/]+\.so$')
    if (!$libs.Count) { throw 'The APK contains no ARM64 native libraries.' }
    foreach ($lib in $libs) {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($lib, $tempLib.FullName, $true)
        $loads = & $readElf -lW $tempLib.FullName | Select-String '^\s+LOAD\s.*\b(0x[0-9a-f]+)\s*$'
        if ($LASTEXITCODE -or !$loads) { throw "Could not inspect ELF segments: $($lib.FullName)" }
        foreach ($load in $loads) {
            if ([Convert]::ToInt64($load.Matches[0].Groups[1].Value, 16) -lt 16384) {
                throw "ELF load segment is not 16 KiB aligned: $($lib.FullName)"
            }
        }
    }
} finally {
    $archive.Dispose()
    Remove-Item -LiteralPath $tempLib.FullName
}
$PSNativeCommandUseErrorActionPreference = $false
$verify = & (Join-Path $javaPath 'bin\java.exe') -jar (Join-Path $tools 'lib\apksigner.jar') verify $apk 2>&1
if ($LASTEXITCODE -ne 1 -or ($verify -join "`n") -notmatch 'Missing META-INF/MANIFEST\.MF') {
    throw 'apksigner did not confirm the expected absence of a signature.'
}
Get-FileHash -LiteralPath $apk -Algorithm SHA256 | Format-List Hash,Path
Write-Host 'Unsigned APK only: not installable or ready for store submission.'
