# Starts a THROWAWAY MariaDB for the tests on port 3317, from a copy of the world's database files.
#   -Fresh : re-copy the files first (only while the world's own database is stopped: a cold copy).
# Stop it afterwards with:  Get-Process mariadbd | Where-Object { $_.Path -and (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)").CommandLine -match '3317' } | Stop-Process
param([switch]$Fresh, [string]$Kit = 'D:\XIForeverOffline')
$root = Split-Path $PSScriptRoot -Parent
$data = Join-Path $root '_testdb\data'
if ($Fresh -or -not (Test-Path $data)) {
    if (Get-Process mariadbd -ErrorAction SilentlyContinue) { throw "A MariaDB is running: stop the world (and its database) before copying." }
    robocopy (Join-Path $Kit 'mariadb\data') $data /MIR /NFL /NDL /NJH /NP | Out-Null
}
$exe = Join-Path $Kit 'mariadb\bin\mariadbd.exe'
Start-Process -FilePath $exe -WindowStyle Hidden -ArgumentList '--no-defaults', "--datadir=$($data -replace '\\','/')", '--port=3317', '--bind-address=127.0.0.1', '--innodb-flush-log-at-trx-commit=2'
for ($i = 0; $i -lt 40; $i++) {
    if (Test-NetConnection 127.0.0.1 -Port 3317 -InformationLevel Quiet -WarningAction SilentlyContinue) { "test database up on port 3317"; exit 0 }
    Start-Sleep -Milliseconds 500
}
throw "test database did not start (see $data\*.err)"
