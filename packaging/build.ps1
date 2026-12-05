# Builds the desktop app and zips it for sharing:
#   build\dist\XIForeverCharEditor\XIForeverCharEditor.exe   (run it from there)
#   build\XIForeverCharEditor-<version>.zip                  (send this one)
# Needs the project's .venv with pywebview and pyinstaller (see README, "Desktop app").
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$py = Join-Path $root '.venv\Scripts\python.exe'
Push-Location $root
try {
    & $py -m PyInstaller packaging\xif-char-editor.spec --noconfirm --distpath build\dist --workpath build\work
    if ($LASTEXITCODE) { throw "PyInstaller failed ($LASTEXITCODE)" }
    $version = (& $py -c "import xifedit; print(xifedit.__version__)").Trim()
    $zip = Join-Path $root "build\XIForeverCharEditor-$version.zip"
    if (Test-Path $zip) { Remove-Item $zip }
    Copy-Item README.md build\dist\XIForeverCharEditor\README.md
    # no screenshots in the zip: docs\ stays out of the app and the in-game files
    Compress-Archive -Path build\dist\XIForeverCharEditor -DestinationPath $zip
    "Built $zip ({0:N1} MB)" -f ((Get-Item $zip).Length / 1MB)
} finally { Pop-Location }
