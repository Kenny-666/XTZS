function Assert-AndroidElfAlignment {
    param([string]$Apk, [string]$NdkRoot)

    $readElf = Join-Path $NdkRoot 'toolchains\llvm\prebuilt\windows-x86_64\bin\llvm-readelf.exe'
    $archive = [IO.Compression.ZipFile]::OpenRead($Apk)
    $tempLib = $null
    try {
        $tempLib = New-TemporaryFile
        $libs = @($archive.Entries | Where-Object FullName -Match '^lib/[^/]+/[^/]+\.so$')
        if (!$libs.Count -or ($libs | Where-Object FullName -NotMatch '^lib/arm64-v8a/')) {
            throw 'Expected native libraries for ARM64 only.'
        }
        foreach ($lib in $libs) {
            [IO.Compression.ZipFileExtensions]::ExtractToFile($lib, $tempLib.FullName, $true)
            $headers = & $readElf -lW $tempLib.FullName
            if ($LASTEXITCODE) { throw "Could not read ELF headers: $($lib.FullName)" }
            $loads = @($headers | Where-Object { $_ -match '^\s+LOAD\s' })
            if (!$loads.Count) { throw "No ELF load segments: $($lib.FullName)" }
            foreach ($line in $loads) {
                if ($line -notmatch '\b0x([0-9a-f]+)\s*$' -or [Convert]::ToInt64($Matches[1], 16) -lt 16384) {
                    throw "ELF load segment is not 16 KiB aligned: $($lib.FullName)"
                }
            }
        }
    } finally {
        $archive.Dispose()
        if ($tempLib) { Remove-Item -LiteralPath $tempLib.FullName }
    }
}
