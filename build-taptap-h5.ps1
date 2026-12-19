$ErrorActionPreference = 'Stop'
& node (Join-Path $PSScriptRoot 'build-h5.cjs')
if ($LASTEXITCODE -ne 0) { throw 'H5 build failed.' }

$output = Join-Path $PSScriptRoot 'dist/h5-qa'
$files = @(Get-ChildItem -LiteralPath $output -File -Recurse | Sort-Object FullName)
$expected = @{}
foreach ($file in $files) {
    $relative = [IO.Path]::GetRelativePath($output, $file.FullName).Replace('\', '/')
    $expected["xtzs/$relative"] = (Get-FileHash -LiteralPath $file.FullName).Hash
}
$zip = Join-Path $PSScriptRoot 'dist/xtzs-taptap-h5.zip'
$tempZip = "$zip.$([guid]::NewGuid()).tmp"
try {
    $archive = [IO.Compression.ZipFile]::Open($tempZip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($name in ($expected.Keys | Sort-Object)) {
            $item = $archive.CreateEntry($name, [IO.Compression.CompressionLevel]::Optimal)
            $item.LastWriteTime = [DateTimeOffset]'2000-01-01T00:00:00Z'
            $source = [IO.File]::OpenRead((Join-Path $output $name.Substring(5)))
            try {
                $target = $item.Open()
                try { $source.CopyTo($target) } finally { $target.Dispose() }
            } finally { $source.Dispose() }
        }
    } finally { $archive.Dispose() }
    Move-Item -LiteralPath $tempZip -Destination $zip -Force
} finally {
    if (Test-Path -LiteralPath $tempZip) { Remove-Item -LiteralPath $tempZip }
}
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
    if ($archive.Entries.Count -ne $expected.Count -or !$archive.GetEntry('xtzs/index.html')) {
        throw 'Expected exactly one game folder with the H5 page and audio assets.'
    }
    foreach ($item in $archive.Entries) {
        $stream = $item.Open()
        try {
            if ((Get-FileHash -InputStream $stream).Hash -ne $expected[$item.FullName]) {
                throw "ZIP entry differs from build output: $($item.FullName)"
            }
            $expected.Remove($item.FullName)
        } finally { $stream.Dispose() }
    }
    if ($expected.Count) { throw 'ZIP is missing build files.' }
} finally { $archive.Dispose() }
Get-FileHash -LiteralPath $zip -Algorithm SHA256 | Format-List Hash,Path
Write-Host "ZIP bytes: $((Get-Item -LiteralPath $zip).Length)"
