# Android / TapTap release runbook

**Status:** Cocos Creator 3.8.8 built `web-mobile` and generated an Android Gradle project. Gradle `assembleDebug` produced an arm64 APK; `apksigner` verified its debug certificate. The debug APK uses `com.example.xtzs.dev`, targets API 26, and is not for store submission. Confirm and set the store-approved target SDK rather than assuming Creator's generated value matches the compile SDK. No physical Android device was connected for runtime verification.

## 1. Prepare a Windows build host

- Use [Cocos Creator **3.8.8**](https://www.cocos.com/en/creator-download), matching `cocos/package.json`. Finish and extract the official Windows archive (or use Dashboard); point `$creator` below to the extracted `CocosCreator.exe`. The documented [Creator build CLI](https://docs.cocos.com/creator/3.8/manual/en/editor/publish/publish-in-command-line.html) still requires a graphical session; it is not a standalone headless builder.
- Install a JDK 17 distribution, such as [Eclipse Temurin](https://github.com/adoptium/temurin17-binaries/releases) or [Microsoft OpenJDK](https://learn.microsoft.com/en-us/java/openjdk/download). Verify the ZIP with `Get-FileHash -Algorithm SHA256` against its matching vendor checksum before extraction. `JAVA_HOME` must be the extracted directory containing `bin\javac.exe`. Temurin `17.0.21.1+2` was downloaded, verified and checked locally; if using it on this host, skip the Microsoft ZIP resume instructions below.
- Use the [official Google Windows Android CLI](https://developer.android.com/tools/agents/android-cli/download.md.txt) (save `android.exe` directly to `%LOCALAPPDATA%\XTZS-Toolchain`), or the [SDK Command-Line Tools](https://developer.android.com/tools/sdkmanager). No Android Studio install is needed to provision these packages. Review any SDK license prompts; do not automate acceptance. Creator's [native setup guide](https://docs.cocos.com/creator/3.8/manual/en/editor/publish/setup-native-development.html) explains where to set SDK/NDK paths and documents Android Studio as the fallback for first-build dependency sync.

To resume the partial x64 JDK download on this host, then verify and extract it (skip this if a verified JDK 17 is already installed):

```powershell
$toolchain = Join-Path $env:LOCALAPPDATA 'XTZS-Toolchain'
$name = 'microsoft-jdk-17.0.21.1-1-windows-x64.zip'
$url = "https://aka.ms/download-jdk/$name"
$zip = Join-Path $toolchain $name
curl.exe -fSL --continue-at - --output $zip $url
if ($LASTEXITCODE -ne 0) { throw 'JDK download incomplete' }
$checksum = curl.exe -fsSL "$url.sha256sum.txt"
if ($LASTEXITCODE -ne 0) { throw 'Official JDK checksum unavailable' }
$expected = [regex]::Match(($checksum -join ' '), '(?i)[0-9a-f]{64}').Value
if (!$expected -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $expected) {
    throw 'JDK SHA-256 verification failed'
}
Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $toolchain 'jdk17')
```

From the repository root, after downloading/extracting the tools:

```powershell
$toolchain = Join-Path $env:LOCALAPPDATA 'XTZS-Toolchain'
$env:JAVA_HOME = 'C:\path\to\extracted-jdk17-directory'
$env:ANDROID_HOME = Join-Path $toolchain 'android-sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$creator = 'C:\path\to\CocosCreator.exe'
$android = Join-Path $toolchain 'android.exe'
& "$env:JAVA_HOME\bin\java.exe" --version
foreach ($package in 'platform-tools', 'platforms/android-36', 'build-tools/36.0.0', 'cmake/3.22.1') {
    & $android --sdk=$env:ANDROID_HOME sdk install $package
    if ($LASTEXITCODE -ne 0) { throw "Android SDK install failed: $package" }
}
```

If `android.exe` stalls bootstrapping, use Google's Windows Command-Line Tools ZIP instead. Follow the SDK Manager guide above to extract it so the batch file is at `android-sdk\cmdline-tools\latest\bin\sdkmanager.bat`, then run:

```powershell
$manager = Join-Path $env:ANDROID_HOME 'cmdline-tools\latest\bin\sdkmanager.bat'
& $manager "--sdk_root=$env:ANDROID_HOME" --licenses
& $manager "--sdk_root=$env:ANDROID_HOME" --install 'platform-tools' 'platforms;android-36' 'build-tools;36.0.0' 'cmake;3.22.1'
```

The upstream 3.8.8 [Gradle properties](https://github.com/cocos/cocos-engine/blob/v3.8.8/templates/android/build/gradle.properties), [app template](https://github.com/cocos/cocos-engine/blob/v3.8.8/templates/android/template/app/build.gradle), and [wrapper](https://github.com/cocos/cocos-engine/blob/v3.8.8/templates/android/build/gradle/wrapper/gradle-wrapper.properties) show compile/target API 36, Build Tools 36.0.0, CMake 3.22.1, and Gradle 8.11.1 (AGP 8.10.1). Verify these against the actual generated project. No global Gradle install is needed. The upstream template leaves `PROP_NDK_VERSION` blank for Creator to fill. Start with `27.0.12077973` **as a candidate**, the [AGP 8.10 default](https://developer.android.com/build/releases/agp-8-10-0-release-notes), not a verified Creator requirement. If Creator specifies another revision, install/select that exact revision instead; record the one that passes Build, Make and device tests. This NDK download is approximately 745 MiB on Windows.

```powershell
$ndkVersion = '27.0.12077973' # replace if Creator requires a different revision
& $android --sdk=$env:ANDROID_HOME sdk install "ndk/$ndkVersion"
# If using SDK Manager instead: & $manager "--sdk_root=$env:ANDROID_HOME" --install "ndk;$ndkVersion"
$env:NDK_ROOT = Join-Path $env:ANDROID_HOME "ndk\$ndkVersion"
npm ci
npm run test:cocos-shared
pwsh -NoProfile -File .\cocos\android-preflight.ps1 -Creator $creator
```

Preflight checks explicit tool locations and local build inputs, exits `1` for missing prerequisites and never accesses signing material. It does not verify asset import, toolchain compatibility or Gradle resolution. If the archive's executable version metadata does not report 3.8.8, confirm the version in Creator's About screen. Configure the same SDK and exact NDK directory in Creator Preferences → Program Manager.

## 2. Establish the Android build task

1. Open `cocos` in 3.8.8, let assets import, and preview `db://assets/Game.scene`. Confirm the scene opens directly into gameplay, not a blank Canvas. Build from a checkout containing `Game.scene`, its `.meta`, and its component metadata with their original UUIDs.
2. In Project → Build, choose **Android**, include `Game.scene`, and select it as the startup scene. Use landscape (left/right), `arm64-v8a`, and GLES3 for the first device build. Turn off Google Play Instant and App Bundle for the TapTap APK path. Keep output under `cocos/build/`. For local smoke testing only, use a temporary application ID (e.g. `com.example.xtzs.dev`) and Creator's debug signing if needed; never upload that APK.
3. Click **Build** to generate the native Gradle project, then **Make** to compile. Keep logs local. Diagnose import/Build errors before Gradle errors; the first Gradle build needs access to Gradle distributions, Google Maven, and Maven Central. If Creator Make fails on dependency sync, inspect the generated project/wrapper and use the [documented Android Studio sync workflow](https://docs.cocos.com/creator/3.8/manual/en/editor/publish/native-options.html#via-cocos-creator) if needed.
4. Export the [Android Build panel options](https://docs.cocos.com/creator/3.8/manual/en/editor/publish/android/build-options-android.html) to a **local** config. If Creator cannot find an installed SDK or NDK via environment variables, set `packages.android.sdkPath`, `ndkPath`, and `javaHome` explicitly in that local config. This resolved Creator's Android export on the build host using NDK `27.0.12077973`. Do not commit machine paths, populated signing configs or generated Gradle files. For CLI reproduction (generation only), from an interactive Windows session:

```powershell
$project = (Resolve-Path .\cocos).Path
$config = (Resolve-Path .\cocos\local\android-build.json).Path
$process = Start-Process -FilePath $creator -ArgumentList "--project `"$project`" --build `"platform=android;configPath=$config`"" -Wait -PassThru
$process.ExitCode # Creator documents 36 for success; 32/34 for failures
```

## 3. Reproduce an unsigned candidate

With the preflight environment set, run `pwsh -NoProfile -File .\cocos\android-build-unsigned.ps1 -ApplicationId com.example.xtzs.verify -VersionCode 67 -VersionName 0.67` from the repository root. Replace the example values with the approved permanent application ID and release version; use an increasing version code for upgrades. This creates a fresh Android ARM64 output, keeps signing material out of the build, and checks target API, manifest debuggability, ZIP and ELF alignment, and the absence of a signature. It prints the path and SHA-256; the resulting APK is not signed or ready for submission. Run only one Creator Android build per checkout at a time.

## 4. Release gates before any TapTap upload

- **Identity:** Release owner confirms the final application ID (reuse the existing ID if updating), approved `versionName` and increasing `versionCode`. Verify them, target/min SDK, ABI and `debuggable=false` in the actual APK; do not infer them from `cocos/package.json`.
- **Signing and verification:** Turn off debug signing. An authorized operator signs outside the workspace using the approved release key. Keep the keystore, passwords and signing configuration out of Git, chat and logs. Run `android-verify-release.ps1` with the approved application ID, public certificate SHA-256, version code/name, and min/target SDK. It checks the exact signed APK for a matching signer, ARM64-only native libraries, non-debuggable status and 16 KiB ZIP/ELF alignment, then prints the APK SHA-256 for device testing and submission.
- **16 KiB alignment with NDK r27:** Disable shared-library compression in the Android build task. In the generated Android app Gradle template, add `"-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON"` to the existing `externalNativeBuild.cmake.arguments` in `defaultConfig`, then rebuild. Verify `zipalign -c -P 16 4` and use the NDK `llvm-readelf -lW` to confirm `LOAD` segment alignment of at least `0x4000` for every shipped ARM64 `.so`. APK ZIP alignment does not prove ELF alignment.
- **Physical devices:** Install that exact signed APK cleanly and, if updating, over the previous signed build without wiping data. Test startup, touch movement and upgrade buttons, landscape and cutouts, background/resume, and save/continue. Include an arm64 device on the supported Android range and a recent device. Check native library and package alignment and test on a [16 KB page-size environment](https://developer.android.com/guide/practices/page-sizes) for compatibility; Creator 3.8.8's engine support alone is not proof that the packaged libraries work.
- **Store review:** [TapTap International's release guide](https://developer.taptap.io/docs/store/store-creategame/) calls for an APK under **Store Info → APK** for testing/download, then store metadata and review. Confirm channel/region, package requirements, rights, privacy disclosures and any applicable local approvals in the intended Developer Center. International instructions are not evidence of China-channel requirements. Do not upload or submit until the artifact and channel checks pass.
