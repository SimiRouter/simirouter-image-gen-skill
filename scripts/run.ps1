$ErrorActionPreference = 'Stop'
$cli = Join-Path $PSScriptRoot 'image-gen.mjs'
$runtime = Join-Path $PSScriptRoot '../runtime/node.exe'

if (-not (Test-Path -LiteralPath $runtime -PathType Leaf)) {
    $runtime = $null
    foreach ($system in Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue) {
        $detected = & $system.Source --version 2>$null
        if ($LASTEXITCODE -eq 0 -and $detected -match '^v([0-9]+)\.' -and [int]$Matches[1] -ge 20) {
            $runtime = $system.Source
            break
        }
    }
}

if (-not $runtime) {
    $version = '24.24.0'
    $architecture = [string][System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture
    # Official manifest at https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
    switch ($architecture) {
        'X64' {
            $platform = 'win-x64'
            $expected = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
        }
        'Arm64' {
            $platform = 'win-arm64'
            $expected = 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f'
        }
        default { throw "This Windows architecture needs a local Node.js 20+ runtime ($architecture)." }
    }
    $cache = $env:SIMIROUTER_RUNTIME_CACHE
    if (-not $cache) { $cache = Join-Path $env:LOCALAPPDATA 'simirouter-image-gen/runtime' }
    $cache = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($cache)
    $name = "node-v$version-$platform"
    $target = Join-Path $cache $name
    $runtime = Join-Path $target 'node.exe'
    if (-not (Test-Path -LiteralPath $runtime -PathType Leaf)) {
        if ($env:SIMIROUTER_OFFLINE -eq '1') { throw 'No compatible Node.js found. Runtime downloads disabled by SIMIROUTER_OFFLINE=1.' }
        [void][IO.Directory]::CreateDirectory($cache)
        $stage = Join-Path $cache ([Guid]::NewGuid().ToString('N'))
        [void][IO.Directory]::CreateDirectory($stage)
        try {
            [Console]::Error.WriteLine("Fetching portable Node.js v$version for $platform...")
            $archive = Join-Path $stage "$name.zip"
            $ProgressPreference = 'SilentlyContinue'
            Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 -Uri "https://nodejs.org/dist/v$version/$name.zip" -OutFile $archive -TimeoutSec 180
            if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ine $expected) {
                throw 'Portable runtime checksum mismatch.'
            }
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $zip = [IO.Compression.ZipFile]::OpenRead($archive)
            $source = Join-Path $stage 'runtime'
            [void][IO.Directory]::CreateDirectory($source)
            try {
                foreach ($file in @('node.exe', 'LICENSE')) {
                    $entry = $zip.GetEntry("$name/$file")
                    if (-not $entry) { throw "Portable runtime archive missing $file." }
                    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $source $file))
                }
            } finally { $zip.Dispose() }
            try { [IO.Directory]::Move($source, $target) }
            catch {
                if (-not (Test-Path -LiteralPath $runtime -PathType Leaf)) { throw }
            }
        } finally {
            # Remove only the unique directory created above, under the resolved cache path.
            $fullStage = [IO.Path]::GetFullPath($stage)
            if ([IO.Path]::GetDirectoryName($fullStage) -eq (Get-Item -LiteralPath $cache).FullName) {
                Remove-Item -LiteralPath $fullStage -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }
}
# ProcessStartInfo.ArgumentList is available on newer PowerShell. Windows PowerShell
# needs a quoted command line to preserve empty arguments and literal double quotes.
$launch = New-Object System.Diagnostics.ProcessStartInfo
$launch.FileName = $runtime
$launch.WorkingDirectory = (Get-Location).ProviderPath
$launch.UseShellExecute = $false
$arguments = @($cli) + @($args)
if ($launch.PSObject.Properties['ArgumentList']) {
    foreach ($argument in $arguments) { $launch.ArgumentList.Add($argument) }
} else {
    $launch.Arguments = ($arguments | ForEach-Object {
        $escaped = [regex]::Replace($_, '(\\*)"', '$1$1\"')
        $escaped = [regex]::Replace($escaped, '\\+$', '$0$0')
        '"' + $escaped + '"'
    }) -join ' '
}
$process = [Diagnostics.Process]::Start($launch)
try {
    $process.WaitForExit()
    exit $process.ExitCode
} finally { $process.Dispose() }