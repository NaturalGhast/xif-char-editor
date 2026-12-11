# Release session wrapper for xif-char-editor (PowerShell).
#
# A release session is a human session, not the agent's. This script:
#   * forces the gate bypass OFF for the current shell;
#   * strips GitHub credentials so the agent (or a child process) cannot reach
#     a remote with them;
#   * keeps the human's gate key available only if the human set it (we never
#     mint it);
#   * runs the test suite and the gate commands with the venv's python.
#
# Run from the repository root:  .\packaging\release_gate\release_gate_wrapper.ps1
# It does NOT push, tag, or publish. That happens only through the publish gate
# after a verified, human-sealed release.

$ErrorActionPreference = 'Stop'

# --- 1. Force bypass OFF for this shell. core.py treats any of
#       {"1","true","yes","on"} as ON; "off" is therefore safe.
$env:GATE_BYPASS = "off"

# --- 2. Remove GitHub credentials from the environment. The agent must not be
#       able to mint a token or hit the remote. The human re-sets their own
#       token in *their* shell when (and only when) they publish.
Remove-Item Env:GITHUB_TOKEN -ErrorAction SilentlyContinue
Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue

# --- 3. The gate key is the human's. We never set it; we only refuse if a
#       publish command tries to run without it (see publishcheck).
# GATE_KEY is intentionally NOT touched here.

# --- 4. Locate the venv python.
$repoRoot = Split-Path -Parent $PSScriptRoot   # packaging/release_gate -> repo root
$venvPython = Join-Path $repoRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    Write-Error "venv python not found at $venvPython. Create the venv first: python -m venv .venv"
}

Push-Location $repoRoot
try {
    Write-Host "Release session: bypass=off, GitHub tokens removed, key=$($env:GATE_KEY ? 'set' : 'NOT set')"
    Write-Host ""
    Write-Host "=== Running test suite ==="
    & $venvPython -m unittest discover -s tests -p "test_*.py"
    $testExit = $LASTEXITCODE
    if ($testExit -ne 0) {
        Write-Warning "Test suite exited $testExit — the gate will refuse to seal."
    }
    Write-Host ""
    Write-Host "Release session ready. To seal:  .venv\Scripts\python.exe -m packaging.release_gate.cli seal --notes release-notes.md --review-digest <hash>"
    Write-Host "To verify:                        .venv\Scripts\python.exe -m packaging.release_gate.cli verify"
} finally {
    Pop-Location
}
exit $testExit
