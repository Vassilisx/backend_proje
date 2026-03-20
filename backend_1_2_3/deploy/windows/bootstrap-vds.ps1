param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CliArgs = @()
)

$ErrorActionPreference = 'Stop'

function Write-Info([string]$m) { Write-Host "[INFO] $m" }
function Write-Warn([string]$m) { Write-Host "[WARN] $m" }
function Write-Fail([string]$m) { Write-Host "[ERROR] $m"; exit 1 }

function Get-Env([string]$n) {
  $i = Get-Item -Path "Env:$n" -ErrorAction SilentlyContinue
  if ($null -ne $i) { return [string]$i.Value }
  return ''
}
function Set-Env([string]$n, [string]$v) { Set-Item -Path "Env:$n" -Value $v }
function Set-Default([string]$n, [string]$v) { if (-not (Get-Env $n)) { Set-Env $n $v } }

function Ensure-Secret([string]$name, [int]$len) {
  if (Get-Env $name) { return }
  $chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.ToCharArray()
  $value = -join (1..$len | ForEach-Object { $chars[(Get-Random -Maximum $chars.Length)] })
  Set-Env $name $value
}

function Test-IsAdmin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $p = New-Object Security.Principal.WindowsPrincipal($id)
  return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Ensure-Elevated {
  if (Test-IsAdmin) { return }
  if ($script:ElevatedMarker) { throw 'Administrator privileges are required.' }
  Write-Info 'Requesting administrator privileges...'
  $args = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath)
  if ($CliArgs.Count -gt 0) { $args += $CliArgs }
  $args += '--elevated'
  Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $args | Out-Null
  exit 0
}

function Show-Help {
  @(
    'Usage:',
    '  deploy\windows\bootstrap-vds.bat',
    '  deploy\windows\bootstrap-vds.bat --reset',
    '  deploy\windows\bootstrap-vds.bat --reinstall-packages',
    '  deploy\windows\bootstrap-vds.bat --postgres-gui',
    '',
    'PostgreSQL installer is downloaded by curl/wget and installed silently.',
    'By default, cached installer is deleted and re-downloaded on each run.',
    'Set POSTGRES_FORCE_REDOWNLOAD=0 to allow cache usage.',
    'Set POSTGRES_INSTALLER_CACHE_DIR to change installer cache location.',
    '',
    '--postgres-gui opens PostgreSQL setup UI and waits until you finish it.'
  ) | ForEach-Object { Write-Host $_ }
}

function Load-KeyValueFile([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  foreach ($line in Get-Content -LiteralPath $Path) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    if ($line.TrimStart().StartsWith('#')) { continue }
    $idx = $line.IndexOf('=')
    if ($idx -lt 1) { continue }
    $key = $line.Substring(0, $idx).Trim()
    $value = $line.Substring($idx + 1)
    if (-not (Get-Env $key)) { Set-Env $key $value }
  }
}

function Save-KeyValueFile([string]$Path, [string[]]$Keys) {
  $dir = Split-Path -Parent $Path
  if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -Path $dir -ItemType Directory -Force | Out-Null }
  $lines = @()
  foreach ($k in $Keys) {
    $v = Get-Env $k
    if ($v) { $lines += "$k=$v" }
  }
  [System.IO.File]::WriteAllLines($Path, $lines, [System.Text.Encoding]::ASCII)
}

function Invoke-External([string]$file, [string[]]$arguments) {
  & $file @arguments
  if ($LASTEXITCODE -ne 0) { throw "Command failed ($LASTEXITCODE): $file $($arguments -join ' ')" }
}

function Refresh-Path {
  $paths = [System.Collections.Generic.List[string]]::new()
  foreach ($p in ($env:Path -split ';')) { if ($p -and -not $paths.Contains($p)) { $paths.Add($p) } }
  foreach ($c in @(
    (Join-Path $env:ALLUSERSPROFILE 'chocolatey\bin'),
    (Join-Path $env:ProgramFiles 'nodejs'),
    (Join-Path (Get-Env 'PG_INSTALL_DIR') 'bin')
  )) {
    if ($c -and (Test-Path -LiteralPath $c) -and -not $paths.Contains($c)) { $paths.Insert(0, $c) }
  }
  $env:Path = ($paths -join ';')
}

function Ensure-Choco {
  Refresh-Path
  if (Get-Command choco.exe -ErrorAction SilentlyContinue) { Write-Info 'Using package manager: choco'; return }
  Write-Info 'Chocolatey is not available. Installing Chocolatey...'
  Set-ExecutionPolicy Bypass -Scope Process -Force
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor 3072
  Invoke-Expression ((New-Object Net.WebClient).DownloadString('https://community.chocolatey.org/install.ps1'))
  Refresh-Path
  if (-not (Get-Command choco.exe -ErrorAction SilentlyContinue)) { throw 'Chocolatey installation failed.' }
}

function Ensure-Node {
  Refresh-Path
  if (Get-Command node.exe -ErrorAction SilentlyContinue) { Write-Info 'Node.js is already available.'; return }
  Write-Info 'Installing Node.js LTS via Chocolatey...'
  Invoke-External 'choco.exe' @('install', (Get-Env 'NODE_CHOCO_ID'), '-y', '--no-progress', '--execution-timeout=5400')
  Refresh-Path
  if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) { throw 'Node.js installation failed.' }
}

function Get-PsqlPath {
  $explicit = Join-Path (Get-Env 'PG_INSTALL_DIR') 'bin\psql.exe'
  if (Test-Path -LiteralPath $explicit) { return $explicit }
  $cmd = Get-Command psql.exe -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $pgRoot = Join-Path $env:ProgramFiles 'PostgreSQL'
  if (Test-Path -LiteralPath $pgRoot) {
    return Get-ChildItem -Path $pgRoot -Recurse -Filter psql.exe -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
  }
  return $null
}

function Get-PgServiceName {
  $preferred = Get-Env 'PG_SERVICE_NAME'
  $svc = Get-Service -Name $preferred -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name -ErrorAction SilentlyContinue
  if ($svc) { return $svc }
  return Get-Service | Where-Object { $_.Name -like 'postgresql*' } | Sort-Object Name | Select-Object -First 1 -ExpandProperty Name
}

function Stop-PgServices {
  foreach ($s in (Get-Service | Where-Object { $_.Name -like 'postgresql*' })) {
    try { Stop-Service -Name $s.Name -Force -ErrorAction SilentlyContinue } catch {}
  }
  Start-Sleep -Seconds 2
}

function Remove-PgLeftovers {
  foreach ($path in @(
    (Get-Env 'PG_DATA_DIR'),
    (Get-Env 'PG_INSTALL_DIR'),
    (Join-Path $env:ProgramFiles 'PostgreSQL')
  )) {
    if ($path -and (Test-Path -LiteralPath $path)) { Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue }
  }
  foreach ($s in (Get-Service | Where-Object { $_.Name -like 'postgresql*' })) {
    try { & sc.exe delete $s.Name *> $null } catch {}
  }
}

function Get-InstallerCacheDir {
  $dir = Get-Env 'POSTGRES_INSTALLER_CACHE_DIR'
  if (-not $dir) { $dir = Join-Path $env:ProgramData 'ecommerce-backend\cache' }
  return $dir
}
function Get-InstallerPath { return Join-Path (Get-InstallerCacheDir) 'postgresql-18.1-1-windows-x64.exe' }
function Get-InstallerLogPath { return Join-Path $env:TEMP 'install-postgresql.log' }
function Get-InstallerLogTail {
  $p = Get-InstallerLogPath
  if (-not (Test-Path -LiteralPath $p)) { return '' }
  try { return ((Get-Content -LiteralPath $p -Tail 80 -ErrorAction SilentlyContinue) -join "`n") } catch { return '' }
}

function Ensure-InstallerDownloaded {
  $cacheDir = Get-InstallerCacheDir
  if (-not (Test-Path -LiteralPath $cacheDir)) {
    New-Item -Path $cacheDir -ItemType Directory -Force | Out-Null
  }
  $path = Get-InstallerPath
  $forceRedownload = Get-Env 'POSTGRES_FORCE_REDOWNLOAD'
  if ($forceRedownload -eq '1' -and (Test-Path -LiteralPath $path)) {
    Write-Info "Deleting cached PostgreSQL installer (POSTGRES_FORCE_REDOWNLOAD=1): $path"
    Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
  } elseif (Test-Path -LiteralPath $path) {
    $f = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
    if ($f -and $f.Length -ge 250MB) {
      Write-Info "Using cached PostgreSQL installer: $path"
      return $path
    }
    Write-Warn "Cached installer is incomplete ($($f.Length) bytes). Re-downloading..."
    Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
  }
  Write-Info 'Downloading PostgreSQL installer (curl/wget)...'
  if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
    Invoke-External 'curl.exe' @('-L', '--fail', '--retry', '8', '--retry-delay', '5', '--retry-all-errors', '--connect-timeout', '30', '--continue-at', '-', '--output', $path, (Get-Env 'POSTGRES_INSTALLER_URL'))
  } elseif (Get-Command wget.exe -ErrorAction SilentlyContinue) {
    Invoke-External 'wget.exe' @('-O', $path, (Get-Env 'POSTGRES_INSTALLER_URL'))
  } else {
    Invoke-WebRequest -Uri (Get-Env 'POSTGRES_INSTALLER_URL') -OutFile $path
  }
  $file = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
  if (-not $file -or $file.Length -lt 250MB) { throw "Installer download is invalid: $path" }
  return $path
}

function Install-Postgres {
  $installer = Ensure-InstallerDownloaded
  $guiMode = (Get-Env 'POSTGRES_GUI_MODE')
  if ($guiMode -eq '1') {
    Write-Info 'Opening PostgreSQL setup UI (POSTGRES_GUI_MODE=1). Complete wizard and finish install.'
    $guiArgs = @(
      '--serverport', (Get-Env 'DB_PORT'),
      '--superpassword', (Get-Env 'PG_SUPER_PASSWORD'),
      '--prefix', (Get-Env 'PG_INSTALL_DIR'),
      '--datadir', (Get-Env 'PG_DATA_DIR'),
      '--servicename', (Get-Env 'PG_SERVICE_NAME'),
      '--enable_acledit', '1'
    )
    $guiProc = Start-Process -FilePath $installer -ArgumentList $guiArgs -PassThru
    $guiProc.WaitForExit()
    if ($guiProc.ExitCode -ne 0) {
      throw "PostgreSQL GUI installer failed with exit code $($guiProc.ExitCode)."
    }
    return
  }

  $timeout = [int](Get-Env 'POSTGRES_INSTALL_TIMEOUT')
  for ($attempt = 1; $attempt -le 2; $attempt++) {
    $log = Get-InstallerLogPath
    if (Test-Path -LiteralPath $log) { Remove-Item -LiteralPath $log -Force -ErrorAction SilentlyContinue }
    Write-Info "Installing PostgreSQL silently (attempt $attempt/2)..."
    $args = @(
      '--mode', 'unattended',
      '--unattendedmodeui', 'none',
      '--serverport', (Get-Env 'DB_PORT'),
      '--superpassword', (Get-Env 'PG_SUPER_PASSWORD'),
      '--prefix', (Get-Env 'PG_INSTALL_DIR'),
      '--datadir', (Get-Env 'PG_DATA_DIR'),
      '--servicename', (Get-Env 'PG_SERVICE_NAME'),
      '--enable_acledit', '1',
      '--install_runtimes', '0',
      '--debugtrace', $log
    )
    $p = Start-Process -FilePath $installer -ArgumentList $args -PassThru -WindowStyle Hidden
    if (-not $p.WaitForExit($timeout * 1000)) {
      try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {}
      $tail = Get-InstallerLogTail
      throw "PostgreSQL installer timed out after $timeout seconds.`n$tail"
    }
    if ($p.ExitCode -eq 0) { return }
    if ($attempt -eq 1) {
      Write-Warn "Installer failed (exit $($p.ExitCode)). Re-downloading and retrying..."
      Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
      $installer = Ensure-InstallerDownloaded
      continue
    }
    $tail = Get-InstallerLogTail
    throw "PostgreSQL installer failed with exit code $($p.ExitCode).`n$tail"
  }
}

function Ensure-Postgres {
  Refresh-Path
  $script:PsqlExe = Get-PsqlPath
  $svc = Get-PgServiceName
  if ($script:PsqlExe -and $svc) { Set-Env 'PG_SERVICE_NAME' $svc; Write-Info 'PostgreSQL is already available.'; return }
  Stop-PgServices
  Remove-PgLeftovers
  Install-Postgres
  Refresh-Path
  $script:PsqlExe = Get-PsqlPath
  if (-not $script:PsqlExe) { throw 'psql.exe was not found after installation.' }
  $svc = Get-PgServiceName
  if (-not $svc) { throw 'PostgreSQL Windows service was not created.' }
  Set-Env 'PG_SERVICE_NAME' $svc
}

function Start-PgServiceAndWait {
  $svc = Get-PgServiceName
  if (-not $svc) { throw 'PostgreSQL service was not found.' }
  Set-Env 'PG_SERVICE_NAME' $svc
  try { Start-Service -Name $svc -ErrorAction SilentlyContinue } catch {}
  for ($i = 0; $i -lt 45; $i++) {
    $state = Get-Service -Name $svc -ErrorAction SilentlyContinue
    if ($state -and $state.Status -eq 'Running') { return }
    Start-Sleep -Seconds 1
  }
  throw "PostgreSQL service $svc did not reach Running state."
}

function Get-PgDataDir {
  $configured = Get-Env 'PG_DATA_DIR'
  if ($configured -and (Test-Path -LiteralPath $configured)) { return $configured }
  $svc = Get-PgServiceName
  if (-not $svc) { return $null }
  $svcInfo = Get-CimInstance Win32_Service -Filter "Name='$svc'" -ErrorAction SilentlyContinue
  if ($svcInfo -and $svcInfo.PathName) {
    if ($svcInfo.PathName -match '(?i)-D\s+"([^"]+)"') { return $matches[1] }
    if ($svcInfo.PathName -match '(?i)-D\s+([^\s"]+)') { return $matches[1] }
  }
  return $null
}

function Test-PostgresAuth {
  $dbHost = Get-Env 'DB_HOST'
  $dbPort = Get-Env 'DB_PORT'
  $pgPass = Get-Env 'PG_SUPER_PASSWORD'
  try {
    $res = Invoke-Psql -arguments @('-h', $dbHost, '-p', $dbPort, '-U', 'postgres', '-d', 'postgres', '-tAc', 'SELECT 1;') -password $pgPass -capture
    return ($res.Output.Trim() -eq '1')
  } catch {
    return $false
  }
}

function Reset-PostgresPasswordViaTrust {
  $dataDir = Get-PgDataDir
  if (-not $dataDir) { throw 'PostgreSQL data directory could not be detected for password recovery.' }
  $hbaPath = Join-Path $dataDir 'pg_hba.conf'
  if (-not (Test-Path -LiteralPath $hbaPath)) { throw "pg_hba.conf was not found: $hbaPath" }

  $backupPath = "$hbaPath.codex.bak"
  Copy-Item -LiteralPath $hbaPath -Destination $backupPath -Force
  $svc = Get-PgServiceName
  $didPatch = $false
  try {
    $lines = Get-Content -LiteralPath $hbaPath -ErrorAction Stop
    $hasLocal = $false
    $hasIpv4 = $false
    $hasIpv6 = $false
    $patched = New-Object System.Collections.Generic.List[string]
    foreach ($line in $lines) {
      if ($line -match '^\s*#') { [void]$patched.Add($line); continue }
      if ($line -match '^\s*local\s+all\s+all\s+') {
        [void]$patched.Add('local all all trust')
        $hasLocal = $true
        continue
      }
      if ($line -match '^\s*host\s+all\s+all\s+127\.0\.0\.1/32\s+') {
        [void]$patched.Add('host all all 127.0.0.1/32 trust')
        $hasIpv4 = $true
        continue
      }
      if ($line -match '^\s*host\s+all\s+all\s+::1/128\s+') {
        [void]$patched.Add('host all all ::1/128 trust')
        $hasIpv6 = $true
        continue
      }
      [void]$patched.Add($line)
    }
    if (-not $hasLocal) { [void]$patched.Add('local all all trust') }
    if (-not $hasIpv4) { [void]$patched.Add('host all all 127.0.0.1/32 trust') }
    if (-not $hasIpv6) { [void]$patched.Add('host all all ::1/128 trust') }

    [System.IO.File]::WriteAllLines($hbaPath, $patched, [System.Text.Encoding]::ASCII)
    $didPatch = $true

    if ($svc) {
      Restart-Service -Name $svc -ErrorAction Stop
      Start-PgServiceAndWait
    }

    $newPass = (Get-Env 'PG_SUPER_PASSWORD') -replace "'", "''"
    Invoke-Psql -arguments @('-h', '127.0.0.1', '-p', (Get-Env 'DB_PORT'), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', "ALTER USER postgres WITH PASSWORD '$newPass';") -password '' | Out-Null
  } finally {
    if ($didPatch -and (Test-Path -LiteralPath $backupPath)) {
      Copy-Item -LiteralPath $backupPath -Destination $hbaPath -Force
      Remove-Item -LiteralPath $backupPath -Force -ErrorAction SilentlyContinue
      if ($svc) {
        Restart-Service -Name $svc -ErrorAction SilentlyContinue
        Start-PgServiceAndWait
      }
    }
  }
}

function Ensure-PostgresAuth {
  if (Test-PostgresAuth) { return }
  if ((Get-Env 'POSTGRES_AUTO_PASSWORD_RESET') -ne '1') {
    throw 'postgres superuser password is invalid. Set PG_SUPER_PASSWORD correctly or enable POSTGRES_AUTO_PASSWORD_RESET=1.'
  }
  Write-Warn 'postgres superuser password is invalid. Attempting automatic local password recovery...'
  Reset-PostgresPasswordViaTrust
  if (-not (Test-PostgresAuth)) {
    throw 'Automatic postgres password recovery failed. Set PG_SUPER_PASSWORD to the actual postgres password and rerun.'
  }
  Write-Info 'postgres superuser password has been synchronized successfully.'
}

function Invoke-Psql([string[]]$arguments, [string]$password, [switch]$capture, [switch]$ignoreFailure) {
  if (-not $script:PsqlExe) { throw 'psql path is not set.' }
  $old = Get-Env 'PGPASSWORD'
  try {
    if ([string]::IsNullOrEmpty($password)) { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue } else { Set-Env 'PGPASSWORD' $password }
    if ($capture) {
      $out = & $script:PsqlExe @arguments 2>&1
      $code = $LASTEXITCODE
      if (-not $ignoreFailure -and $code -ne 0) { throw ($out | Out-String) }
      return [pscustomobject]@{ Code = $code; Output = [string]($out | Out-String) }
    }
    & $script:PsqlExe @arguments *> $null
    $code = $LASTEXITCODE
    if (-not $ignoreFailure -and $code -ne 0) { throw "psql failed with exit code $code" }
    return $code
  } finally {
    if ([string]::IsNullOrEmpty($old)) { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue } else { Set-Env 'PGPASSWORD' $old }
  }
}

function Ensure-DatabaseAndRole {
  $dbHost = Get-Env 'DB_HOST'
  $dbPort = Get-Env 'DB_PORT'
  $dbUser = Get-Env 'DB_USER'
  $dbName = Get-Env 'DB_NAME'
  $dbPassword = (Get-Env 'DB_PASSWORD') -replace "'", "''"
  $dbUserEsc = $dbUser -replace '"', '""'
  $dbNameEsc = $dbName -replace '"', '""'
  $dbUserLit = $dbUser -replace "'", "''"
  $dbNameLit = $dbName -replace "'", "''"
  $pgPass = Get-Env 'PG_SUPER_PASSWORD'

  $roleExists = (Invoke-Psql -arguments @('-h', $dbHost, '-p', $dbPort, '-U', 'postgres', '-d', 'postgres', '-tAc', "SELECT 1 FROM pg_roles WHERE rolname='$dbUserLit';") -password $pgPass -capture).Output.Trim()
  if ($roleExists -ne '1') {
    Invoke-Psql -arguments @('-h', $dbHost, '-p', $dbPort, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', "CREATE ROLE `"$dbUserEsc`" LOGIN PASSWORD '$dbPassword';") -password $pgPass | Out-Null
  }
  Invoke-Psql -arguments @('-h', $dbHost, '-p', $dbPort, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', "ALTER ROLE `"$dbUserEsc`" WITH LOGIN PASSWORD '$dbPassword';") -password $pgPass | Out-Null

  $dbExists = (Invoke-Psql -arguments @('-h', $dbHost, '-p', $dbPort, '-U', 'postgres', '-d', 'postgres', '-tAc', "SELECT 1 FROM pg_database WHERE datname='$dbNameLit';") -password $pgPass -capture).Output.Trim()
  if ($dbExists -ne '1') {
    Invoke-Psql -arguments @('-h', $dbHost, '-p', $dbPort, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', "CREATE DATABASE `"$dbNameEsc`" OWNER `"$dbUserEsc`";") -password $pgPass | Out-Null
  }
}

function Write-EnvProduction {
  $dbUrl = "postgresql://$(Get-Env 'DB_USER'):$(Get-Env 'DB_PASSWORD')@$(Get-Env 'DB_HOST'):$(Get-Env 'DB_PORT')/$(Get-Env 'DB_NAME')?schema=public"
  $lines = @(
    'NODE_ENV=production',
    'ENV_FILE_PATH=.env.production',
    "HOST=$(Get-Env 'APP_HOST')",
    "PORT=$(Get-Env 'APP_PORT')",
    "DATABASE_URL=$dbUrl",
    "JWT_ACCESS_SECRET=$(Get-Env 'JWT_ACCESS_SECRET')",
    "JWT_REFRESH_SECRET=$(Get-Env 'JWT_REFRESH_SECRET')",
    'JWT_ACCESS_TTL=15m',
    'JWT_REFRESH_TTL=30d',
    'BCRYPT_SALT_ROUNDS=10',
    "ADMIN_EMAIL=$(Get-Env 'ADMIN_EMAIL')",
    "ADMIN_USERNAME=$(Get-Env 'ADMIN_USERNAME')",
    "ADMIN_PASSWORD=$(Get-Env 'ADMIN_PASSWORD')",
    "ADMIN_FIRST_NAME=$(Get-Env 'ADMIN_FIRST_NAME')",
    "ADMIN_LAST_NAME=$(Get-Env 'ADMIN_LAST_NAME')"
  )
  [System.IO.File]::WriteAllLines($script:EnvFile, $lines, [System.Text.Encoding]::ASCII)
  $env:NODE_ENV = 'production'
  $env:ENV_FILE_PATH = '.env.production'
  $env:HOST = Get-Env 'APP_HOST'
  $env:PORT = Get-Env 'APP_PORT'
  $env:DATABASE_URL = $dbUrl
}

function Build-App {
  if (Test-Path -LiteralPath (Join-Path $script:ProjectRoot 'package-lock.json')) {
    Invoke-External 'cmd.exe' @('/c', 'npm ci --include=dev')
  } else {
    Invoke-External 'cmd.exe' @('/c', 'npm install --include=dev')
  }
  Invoke-External 'cmd.exe' @('/c', 'npx prisma generate')
  Invoke-External 'cmd.exe' @('/c', 'npx prisma migrate deploy')
  Invoke-External 'cmd.exe' @('/c', 'npm run build')
  Invoke-External 'node.exe' @('scripts\seed-production.js')
  Invoke-External 'cmd.exe' @('/c', 'npm prune --omit=dev')
}

function Ensure-FirewallRule([string]$name, [string]$port, [string]$remoteIp) {
  & netsh advfirewall firewall delete rule name="$name" *> $null
  $args = @('advfirewall', 'firewall', 'add', 'rule', "name=$name", 'dir=in', 'action=allow', 'protocol=TCP', "localport=$port")
  if ($remoteIp) { $args += "remoteip=$remoteIp" }
  & netsh @args *> $null
}

function Register-StartupTask {
  $taskName = Get-Env 'TASK_NAME'
  $old = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if ($old) { Unregister-ScheduledTask -TaskName $taskName -Confirm:$false }
  $runBat = Join-Path $script:ProjectRoot 'deploy\windows\run-production.bat'
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"`"$runBat`"`""
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
}

function Start-AppTaskAndWait {
  Start-ScheduledTask -TaskName (Get-Env 'TASK_NAME')
  $port = [int](Get-Env 'APP_PORT')
  for ($i = 0; $i -lt [int](Get-Env 'APP_READY_TIMEOUT'); $i++) {
    $ok = Test-NetConnection -ComputerName 127.0.0.1 -Port $port -InformationLevel Quiet -WarningAction SilentlyContinue
    if ($ok) { return }
    Start-Sleep -Seconds 1
  }
  throw "Application port $port did not become ready in time."
}

function Reset-State([switch]$KeepPackages) {
  $task = Get-ScheduledTask -TaskName (Get-Env 'TASK_NAME') -ErrorAction SilentlyContinue
  if ($task) {
    try { Stop-ScheduledTask -TaskName (Get-Env 'TASK_NAME') -ErrorAction SilentlyContinue } catch {}
    Unregister-ScheduledTask -TaskName (Get-Env 'TASK_NAME') -Confirm:$false
  }
  Stop-PgServices
  if ($KeepPackages) { return }
  Remove-PgLeftovers
  foreach ($p in @($script:EnvFile, (Join-Path $script:ProjectRoot 'dist'), (Join-Path $script:ProjectRoot 'logs'))) {
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

$script:ResetMode = $CliArgs -contains '--reset' -or $CliArgs -contains '-Reset'
$script:ReinstallPackagesMode = $CliArgs -contains '--reinstall-packages'
$script:PostgresGuiMode = $CliArgs -contains '--postgres-gui'
$script:ElevatedMarker = $CliArgs -contains '--elevated' -or $CliArgs -contains '-Elevated'
$script:HelpMode = $CliArgs -contains '--help' -or $CliArgs -contains '-Help' -or $CliArgs -contains '/?'

$script:ScriptDir = Split-Path -Parent $PSCommandPath
$script:ProjectRoot = (Resolve-Path (Join-Path $script:ScriptDir '..\..')).Path
Set-Location $script:ProjectRoot

$script:EnvFile = Join-Path $script:ProjectRoot '.env.production'
$script:StateFile = Join-Path $script:ProjectRoot 'deploy\windows\bootstrap-state.env'
Load-KeyValueFile $script:StateFile
Load-KeyValueFile $script:EnvFile

Set-Default 'APP_NAME' 'ecommerce-backend'
Set-Default 'APP_PORT' '3000'
Set-Default 'APP_HOST' '0.0.0.0'
Set-Default 'APP_READY_TIMEOUT' '120'
Set-Default 'DB_HOST' '127.0.0.1'
Set-Default 'DB_PORT' '5432'
Set-Default 'DB_NAME' 'ecommerce'
Set-Default 'DB_USER' 'ecommerce_app'
Set-Default 'PG_SERVICE_NAME' 'ecommerce-postgres'
Set-Default 'PG_INSTALL_DIR' 'C:\PostgreSQL'
Set-Default 'PG_DATA_DIR' 'C:\PostgreSQL\data'
Set-Default 'NODE_CHOCO_ID' 'nodejs-lts'
Set-Default 'POSTGRES_CHOCO_ID' 'postgresql18'
Set-Default 'POSTGRES_INSTALLER_URL' 'https://get.enterprisedb.com/postgresql/postgresql-18.1-1-windows-x64.exe'
Set-Default 'POSTGRES_INSTALL_TIMEOUT' '3600'
Set-Default 'POSTGRES_FORCE_REDOWNLOAD' '1'
Set-Default 'POSTGRES_INSTALLER_CACHE_DIR' 'C:\ProgramData\ecommerce-backend\cache'
Set-Default 'POSTGRES_GUI_MODE' '0'
Set-Default 'POSTGRES_AUTO_PASSWORD_RESET' '1'
Set-Default 'TASK_NAME' 'ECommerceBackend'
Set-Default 'FIREWALL_RULE_NAME' 'ecommerce-backend-3000'
Set-Default 'DB_FIREWALL_RULE_NAME' 'ecommerce-backend-postgres-5432'
Set-Default 'ADMIN_EMAIL' 'admin@localhost'
Set-Default 'ADMIN_USERNAME' 'admin'
Set-Default 'ADMIN_FIRST_NAME' 'System'
Set-Default 'ADMIN_LAST_NAME' 'Administrator'

Ensure-Secret 'DB_PASSWORD' 24
Ensure-Secret 'PG_SUPER_PASSWORD' 24
Ensure-Secret 'JWT_ACCESS_SECRET' 48
Ensure-Secret 'JWT_REFRESH_SECRET' 64
Ensure-Secret 'ADMIN_PASSWORD' 20

Save-KeyValueFile -Path $script:StateFile -Keys @(
  'DB_PASSWORD',
  'PG_SUPER_PASSWORD',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'ADMIN_PASSWORD',
  'ADMIN_EMAIL',
  'ADMIN_USERNAME',
  'ADMIN_FIRST_NAME',
  'ADMIN_LAST_NAME',
  'DB_HOST',
  'DB_PORT',
  'DB_NAME',
  'DB_USER',
  'APP_PORT',
  'APP_HOST'
)

if ($script:PostgresGuiMode) { Set-Env 'POSTGRES_GUI_MODE' '1' }

if ($script:HelpMode) { Show-Help; exit 0 }

try {
  Ensure-Elevated
  Ensure-Choco
  if ($script:ResetMode -or $script:ReinstallPackagesMode) {
    Write-Info 'Full reset/reinstall mode enabled.'
    Reset-State
  } else {
    Reset-State -KeepPackages
  }

  Ensure-Node
  Ensure-Postgres
  Start-PgServiceAndWait
  $script:PsqlExe = Get-PsqlPath
  Ensure-PostgresAuth
  Ensure-DatabaseAndRole
  Write-EnvProduction
  Build-App
  Ensure-FirewallRule -name (Get-Env 'FIREWALL_RULE_NAME') -port (Get-Env 'APP_PORT') -remoteIp ''
  Register-StartupTask
  Start-AppTaskAndWait

  Write-Host ''
  Write-Host 'Bootstrap completed successfully.'
  Write-Host "Application URL : http://localhost:$(Get-Env 'APP_PORT')/api"
  Write-Host "Admin email     : $(Get-Env 'ADMIN_EMAIL')"
  Write-Host "Admin username  : $(Get-Env 'ADMIN_USERNAME')"
  Write-Host "Admin password  : $(Get-Env 'ADMIN_PASSWORD')"
  Write-Host ''
  exit 0
} catch {
  Write-Host ''
  Write-Fail $_.Exception.Message
}
