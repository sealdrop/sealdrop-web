#!/usr/bin/env pwsh
# Installs the SealDrop CLI without requiring Node.js.
#
#   irm https://sealdrop.io/install-cli.ps1 | iex
#
# This script is deliberately thin: it finds a release, verifies a signed
# manifest, verifies a checksum, then places one file. Nothing else - no
# package-manager calls, no admin elevation. Inspect it first:
#   irm https://sealdrop.io/install-cli.ps1 | Out-File install-cli.ps1

$ErrorActionPreference = "Stop"

function Info($msg) { Write-Host "-> $msg" -ForegroundColor Blue }
function Ok($msg) { Write-Host "OK: $msg" -ForegroundColor Green }
function Fail($msg) { Write-Host "FAIL: $msg" -ForegroundColor Red; exit 1 }

# Requires PowerShell 7+ for System.Security.Cryptography.ECDsa's PEM import
# and raw signature verification - PowerShell 5.1's .NET Framework runtime
# lacks these APIs. ML-DSA-65 verification additionally uses an OpenSSL 3.5+
# binary when available; without it the classical ECDSA signature is verified
# and a warning is shown (set $env:SEALDROP_REQUIRE_PQ=1 to fail closed).
# Use 'npx @sealdrop/cli' if you can't install pwsh 7.
if ($PSVersionTable.PSVersion.Major -lt 7) {
    Fail "This installer requires PowerShell 7+. Install: winget install Microsoft.PowerShell`nOr use 'npx @sealdrop/cli' instead."
}

$Repo = "sealdrop/sealdrop-cli"

# Pinned signing keys for cli-manifest.json - also published at
# https://sealdrop.io/cli-manifest-public.pem and
# https://sealdrop.io/cli-manifest-pq-public.pem for independent inspection.
$CliManifestPublicKeyPem = @"
-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEGLdz/SHEHmRa82hwuoq+VrF6jxzB
7Qa/k1tN7cnVR70MDjDTQlQyuvbrHFppVbk/TRlnGs0b6DQFv5egq8nuDA==
-----END PUBLIC KEY-----
"@
$CliManifestPqPublicKeyPem = @"
-----BEGIN PUBLIC KEY-----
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
WjmU0lse
-----END PUBLIC KEY-----
"@

switch ([System.Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture) {
    "X64"   { $Arch = "x64" }
    "Arm64" { $Arch = "arm64" }
    default { Fail "Unsupported architecture: $_" }
}

$Version = $env:SEALDROP_CLI_VERSION
if (-not $Version) {
    Info "Looking up the latest release..."
    $latest = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest"
    if (-not $latest.tag_name) { Fail "Could not determine the latest release. Set `$env:SEALDROP_CLI_VERSION to pin a version (also avoids GitHub API rate limits)." }
    $Version = $latest.tag_name.TrimStart("v")
}

$AssetName = "sealdrop-$Version-windows-$Arch.exe"
$ReleaseUrl = "https://github.com/$Repo/releases/download/v$Version"
$BinaryUrl = "$ReleaseUrl/$AssetName"
$ManifestUrl = "$ReleaseUrl/cli-manifest.json"

$TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("sealdrop-install-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $TmpDir | Out-Null
try {
    $BinaryPath = Join-Path $TmpDir "sealdrop.exe"
    $ManifestPath = Join-Path $TmpDir "cli-manifest.json"

    Info "Downloading $BinaryUrl"
    Invoke-WebRequest -Uri $BinaryUrl -OutFile $BinaryPath

    Info "Downloading $ManifestUrl"
    Invoke-WebRequest -Uri $ManifestUrl -OutFile $ManifestPath

    # 1) Verify the manifest's signature BEFORE trusting anything inside it.
    # The signed payload is a literal string field, extracted verbatim - never
    # re-serialized through ConvertTo-Json, which would silently reformat
    # values (e.g. it strips trailing zero milliseconds from ISO timestamps)
    # and break verification unpredictably.
    $manifest = Get-Content -Raw -Path $ManifestPath | ConvertFrom-Json
    if (-not $manifest.payload -or -not $manifest.signature.value) {
        Fail "cli-manifest.json has no payload/signature - aborting."
    }
    $payloadBytes = [System.Text.Encoding]::UTF8.GetBytes($manifest.payload)
    $signatureBytes = [Convert]::FromBase64String($manifest.signature.value)

    $ecdsa = [System.Security.Cryptography.ECDsa]::Create()
    $ecdsa.ImportFromPem($CliManifestPublicKeyPem)
    $valid = $ecdsa.VerifyData(
        $payloadBytes,
        $signatureBytes,
        [System.Security.Cryptography.HashAlgorithmName]::SHA256,
        [System.Security.Cryptography.DSASignatureFormat]::Rfc3279DerSequence
    )
    if (-not $valid) {
        Fail "Signature verification FAILED for cli-manifest.json. Refusing to install - this release may be tampered with."
    }
    Ok "Classical manifest signature verified (ECDSA)"

    # 1b) Verify the ML-DSA-65 post-quantum signature when the manifest carries one.
    $pqAlg = $manifest.signature.pq.alg
    $pqValue = $manifest.signature.pq.value
    if ($pqValue) {
        if ($pqAlg -ne "ML-DSA-65") { Fail "Unsupported post-quantum signature algorithm: $pqAlg" }
        $pqSigPath = Join-Path $TmpDir "pq-signature.bin"
        [System.IO.File]::WriteAllBytes($pqSigPath, [Convert]::FromBase64String($pqValue))
        $pqKeyPath = Join-Path $TmpDir "pq-pubkey.pem"
        [System.IO.File]::WriteAllText($pqKeyPath, $CliManifestPqPublicKeyPem)
        $payloadPath = Join-Path $TmpDir "payload.json"
        [System.IO.File]::WriteAllBytes($payloadPath, $payloadBytes)

        $openssl = Get-Command openssl -ErrorAction SilentlyContinue
        $supportsMlDsa = $false
        if ($openssl) {
            try {
                $algorithms = (& $openssl.Source list -signature-algorithms 2>$null) -join "`n"
                $supportsMlDsa = $algorithms -match "ML-DSA-65"
            } catch { $supportsMlDsa = $false }
        }
        if ($supportsMlDsa) {
            & $openssl.Source pkeyutl -verify -pubin -inkey $pqKeyPath -rawin -in $payloadPath -sigfile $pqSigPath *> $null
            if ($LASTEXITCODE -ne 0) {
                Fail "Post-quantum signature verification FAILED for cli-manifest.json. Refusing to install - this release may be tampered with."
            }
            Ok "Post-quantum manifest signature verified (ML-DSA-65)"
        } elseif ($env:SEALDROP_REQUIRE_PQ -eq "1") {
            Fail "OpenSSL on this system cannot verify ML-DSA-65 signatures, and SEALDROP_REQUIRE_PQ=1 is set. Install OpenSSL 3.5+ (or use 'npx @sealdrop/cli')."
        } else {
            Write-Warning "OpenSSL here does not support ML-DSA-65; only the classical ECDSA signature was verified. Set `$env:SEALDROP_REQUIRE_PQ=1 to require post-quantum verification (needs OpenSSL 3.5+)."
        }
    } else {
        if ($env:SEALDROP_REQUIRE_PQ -eq "1") { Fail "Legacy manifest has no post-quantum signature and SEALDROP_REQUIRE_PQ=1 is set." }
        Write-Warning "Legacy manifest has no post-quantum signature; only the classical ECDSA signature was verified."
    }

    # 2) Only now look up this platform's checksum and verify the binary against it.
    $payload = $manifest.payload | ConvertFrom-Json
    $expected = ($payload.assets | Where-Object { $_.path -eq $AssetName }).sha256
    if (-not $expected) { Fail "No checksum entry for $AssetName in cli-manifest.json." }

    $actual = (Get-FileHash -Algorithm SHA256 -Path $BinaryPath).Hash.ToLower()
    if ($actual -ne $expected) {
        Fail "Checksum mismatch for $AssetName (expected $expected, got $actual). Refusing to install."
    }
    Ok "Binary checksum verified"

    # 3) Only after both checks pass, install - no admin elevation required.
    $InstallDir = $env:SEALDROP_CLI_INSTALL_DIR
    if (-not $InstallDir) { $InstallDir = Join-Path $env:LOCALAPPDATA "SealDrop\bin" }
    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    $DestPath = Join-Path $InstallDir "sealdrop.exe"
    Move-Item -Force -Path $BinaryPath -Destination $DestPath
    Ok "Installed to $DestPath"

    if (-not $env:SEALDROP_CLI_NO_PATH_UPDATE) {
        $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
        $pathEntries = $userPath -split ";" | Where-Object { $_ -ne "" }
        if ($pathEntries -notcontains $InstallDir) {
            [Environment]::SetEnvironmentVariable("Path", "$userPath;$InstallDir", "User")
            Info "Added $InstallDir to your user PATH (open a new terminal for it to take effect)"
        }
    }

    & $DestPath --version
}
finally {
    Remove-Item -Recurse -Force -Path $TmpDir -ErrorAction SilentlyContinue
}
