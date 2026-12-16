# Run in PowerShell 7 with the stable MSVC Rust toolchain and Node 24.
[CmdletBinding()]
param([switch] $SkipFrontend)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root
try {
    if (-not $SkipFrontend) {
        npm ci
        if ($LASTEXITCODE) { throw 'npm ci failed' }
        npm run build
        if ($LASTEXITCODE) { throw 'The viewer build failed' }
    }
    cargo +stable build --manifest-path src-tauri/Cargo.toml --locked --release --features custom-protocol --bin teams-assist
    if ($LASTEXITCODE) { throw 'The Windows build failed' }
    $Target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $Root 'src-tauri/target' }
    $Release = Join-Path $Target 'release'
    $Out = Join-Path $Root 'artifacts/Teams-Assist-Windows-x64'
    New-Item -ItemType Directory -Force -Path $Out | Out-Null
    $Exe = Join-Path $Out 'Teams-Assist.exe'
    Copy-Item (Join-Path $Release 'teams-assist.exe') $Exe
    if (Test-Path (Join-Path $Release 'WebView2Loader.dll')) {
        Copy-Item (Join-Path $Release 'WebView2Loader.dll') $Out
    }
    node docs/build-guide.mjs
    if ($LASTEXITCODE) { throw 'The offline guide build failed' }
    Copy-Item 'artifacts/Teams-Assist-Guide.html' $Out
    Copy-Item 'docs/START.txt' $Out
    @('@echo off', 'start "" "%~dp0Teams-Assist.exe" --check-teams') | Set-Content (Join-Path $Out 'Check-Teams.cmd') -Encoding ASCII
    Copy-Item -Path 'docs/licenses' -Destination $Out -Recurse -Force
    Copy-Item 'tests/fixtures/meeting.vtt' (Join-Path $Out '2025-05-14_0930_Sample.vtt')

    # Use temporary, isolated WebViews. Never load Teams, SSO, or the user's database.
    $Work = Join-Path ([IO.Path]::GetTempPath()) ('assist-' + [guid]::NewGuid())
    New-Item -ItemType Directory -Path $Work | Out-Null
    $Process = Start-Process -FilePath $Exe -ArgumentList '--self-test' -WorkingDirectory $Work -PassThru
    if (-not $Process.WaitForExit(90000)) {
        $Process.Kill($true)
        throw 'Windows self-test timed out'
    }
    $Report = Join-Path $Work 'teams-assist-self-test.json'
    if (-not (Test-Path $Report)) { throw "Self-test produced no report. Exit code $($Process.ExitCode)" }
    $Result = Get-Content $Report -Raw
    Write-Output $Result
    if ($Process.ExitCode -ne 0 -or ($Result | ConvertFrom-Json).result -ne 'ok') { throw 'Windows self-test failed' }
    Copy-Item $Report $Out
    $Manifest = Join-Path $Out 'SHA256SUMS.txt'
    $Checksums = foreach ($File in (Get-ChildItem -LiteralPath $Out -File -Recurse | Sort-Object -Property FullName)) {
        if ($File.FullName -eq $Manifest) { continue }
        $Hash = Get-FileHash -LiteralPath $File.FullName -Algorithm SHA256
        $FileName = [IO.Path]::GetRelativePath($Out, $File.FullName).Replace('\', '/')
        "$($Hash.Hash.ToLowerInvariant())  $FileName"
    }
    Set-Content -LiteralPath $Manifest -Value $Checksums -Encoding utf8NoBOM
    Compress-Archive -Path "$Out/*" -DestinationPath "$Out.zip" -Force
    Write-Output "Created $Out.zip"
} finally {
    Pop-Location
}
