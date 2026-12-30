param(
    [Parameter(Mandatory = $true)][string]$Destination,
    [switch]$Setup,
    [string]$Project,
    [string]$ConfigDir = (Join-Path $HOME '.nowment')
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$keepLocalDays = 7
$keepDailyDays = 14
$keepWeeklyDays = 56

$repository = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path
$backupDir = Join-Path $repository 'data/backups'
$log = Join-Path $backupDir 'backup.log'
$media = Join-Path $backupDir 'media'
$mediaPartial = "$media.partial"
$mediaPrevious = "$media.previous"
$verifyPartial = Join-Path $backupDir 'verify.partial'
$passwordFile = Join-Path $ConfigDir 'restic-password'
$pingFile = Join-Path $ConfigDir 'ping-url'
$stampFormat = 'yyyyMMdd-HHmmssfff'
$name = "nowment-$([DateTime]::UtcNow.ToString($stampFormat)).dump"
$dump = Join-Path $backupDir $name
$dumpPartial = "$dump.partial"
$containerDump = "/tmp/$name"

function Find-Tool([string]$Tool, [string]$Fallback) {
    $found = Get-Command $Tool -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { return $found.Source }
    $path = Get-Item -Path (Join-Path $env:LOCALAPPDATA $Fallback) -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $path) { throw "$Tool is not installed." }
    $path.FullName
}

function Invoke-Checked([string]$Failure, [scriptblock]$Command) {
    $ErrorActionPreference = 'Continue'
    $output = & $Command
    if ($LASTEXITCODE -ne 0) { throw $Failure }
    $output
}

function Find-Project {
    $names = @(Invoke-Checked 'Docker did not list its containers.' { & $docker ps -a --format '{{.Names}}' })
    if ($names -notcontains 'nowment-self-db-1' -and $names -contains 'daybook-self-db-1') { return 'daybook-self' }
    'nowment-self'
}

function Find-Restic {
    Find-Tool 'restic' 'Microsoft/WinGet/Packages/restic.restic_*/restic*.exe'
}

function Invoke-Restic([string]$Failure, [string]$Store, [string[]]$Arguments) {
    Invoke-Checked $Failure { & $restic @Arguments -r $Store --password-file $passwordFile }
}

function Write-Log([string]$Line) {
    Add-Content -LiteralPath $log -Value "$([DateTime]::Now.ToString('s')) $Line"
}

function Send-Ping([string]$Suffix) {
    if (-not (Test-Path -LiteralPath $pingFile)) { return }
    try {
        $url = (Get-Content -LiteralPath $pingFile -TotalCount 1).Trim()
        Invoke-WebRequest -Uri "$url$Suffix" -UseBasicParsing -TimeoutSec 10 | Out-Null
    } catch {
        Write-Log 'WARNING the alert ping failed'
    }
}

function Remove-IfPresent([string]$Path) {
    if (Test-Path -LiteralPath $Path) { Remove-Item -LiteralPath $Path -Recurse -Force }
}

function Get-Store {
    if (-not (Test-Path -LiteralPath $Destination -PathType Container)) { throw 'Backup destination is unavailable.' }
    $separator = [IO.Path]::DirectorySeparatorChar
    $target = (Resolve-Path -LiteralPath $Destination).Path.TrimEnd($separator)
    if ("$target$separator".StartsWith("$repository$separator", [StringComparison]::OrdinalIgnoreCase)) { throw 'Backup destination must be outside the repository.' }
    Join-Path $target 'restic'
}

function New-Password {
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $random.GetBytes($bytes)
    $random.Dispose()
    New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
    [IO.File]::WriteAllText($passwordFile, '')
    if ($env:OS -eq 'Windows_NT') {
        $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        Invoke-Checked 'Could not make the password file private.' { icacls $passwordFile /inheritance:r /grant:r "*${owner}:(F)" /q } | Out-Null
    }
    [IO.File]::WriteAllText($passwordFile, [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_'))
}

function Initialize-Store {
    $store = Get-Store
    $exists = Test-Path -LiteralPath (Join-Path $store 'config')
    if (-not (Test-Path -LiteralPath $passwordFile)) {
        if ($exists) { throw "This folder already has an encrypted store. Put its password from your password manager in $passwordFile first." }
        New-Password
    }
    if ($exists) {
        Invoke-Restic 'The password does not open the encrypted store.' $store 'cat', 'config' | Out-Null
        Write-Output "The encrypted store is already set up: $store"
        return
    }
    Invoke-Restic 'Could not create the encrypted store.' $store 'init' | Out-Null
    Write-Output "Encrypted store created: $store"
    Write-Output "Save the password in $passwordFile in your password manager now. Without it, the backups cannot be opened."
}

function Save-LocalCopies {
    Invoke-Checked 'pg_dump failed.' { & $docker exec $db sh -c ('pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f ' + $containerDump) }
    Invoke-Checked 'Could not copy the dump from Docker.' { & $docker cp "${db}:$containerDump" $dumpPartial } | Out-Null
    Move-Item -LiteralPath $dumpPartial -Destination $dump
    Invoke-Checked 'Could not copy the photo and audio files from Docker.' { & $docker cp "${api}:/data/media" $mediaPartial } | Out-Null
    if (Test-Path -LiteralPath $media) { [IO.Directory]::Move($media, $mediaPrevious) }
    try {
        [IO.Directory]::Move($mediaPartial, $media)
    } catch {
        Restore-PreviousMedia
        throw
    }
    Remove-IfPresent $mediaPrevious
}

function Restore-PreviousMedia {
    if ((Test-Path -LiteralPath $mediaPrevious) -and -not (Test-Path -LiteralPath $media)) { [IO.Directory]::Move($mediaPrevious, $media) }
}

function Remove-Leftovers {
    & $docker exec $db sh -c 'rm -f /tmp/nowment-*.dump'
    Get-ChildItem -LiteralPath $backupDir -File | Where-Object { $_.Name -cmatch '^nowment-\d{8}-\d{9}\.dump\.partial$' } | ForEach-Object { Remove-Item -LiteralPath $_.FullName }
    Restore-PreviousMedia
    foreach ($path in $mediaPrevious, $mediaPartial, $verifyPartial) { Remove-IfPresent $path }
}

function Get-MediaRows {
    [int](Invoke-Checked 'Could not count the photos and recordings in the database.' { & $docker exec $db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c ''SELECT count(*) FROM media''' })
}

function Get-MediaFiles {
    $root = (Get-Item -LiteralPath $media).FullName
    Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object { "/media/$($_.FullName.Substring($root.Length + 1).Replace('\', '/'))|$($_.Length)" }
}

function Save-EncryptedCopy([string]$Store) {
    Invoke-Restic 'Could not open the encrypted store.' $Store 'unlock' | Out-Null
    Push-Location -LiteralPath $backupDir
    try {
        $lines = Invoke-Restic 'The encrypted copy failed.' $Store 'backup', '--host', 'nowment', '--json', $name, 'media'
    } finally {
        Pop-Location
    }
    $summary = $lines | Where-Object { $_ -match '"message_type":"summary"' } | Select-Object -Last 1 | ConvertFrom-Json
    if (-not $summary.snapshot_id) { throw 'The encrypted copy did not report a snapshot.' }
    $summary.snapshot_id
}

function Confirm-EncryptedCopy([string]$Store, [string]$Snapshot, [string]$Hash, [string[]]$Expected) {
    Invoke-Restic 'The encrypted store failed its check.' $Store 'check', '--read-data' | Out-Null
    Invoke-Restic 'Could not restore the dump from the encrypted copy.' $Store 'restore', $Snapshot, '--target', $verifyPartial, '--include', "/$name" | Out-Null
    $restored = Join-Path $verifyPartial $name
    if (-not (Test-Path -LiteralPath $restored) -or (Get-FileHash -Algorithm SHA256 -LiteralPath $restored).Hash -ne $Hash) { throw 'The restored dump does not match the local dump.' }
    $nodes = Invoke-Restic 'Could not list the encrypted copy.' $Store 'ls', $Snapshot, '--json'
    $stored = @($nodes | ConvertFrom-Json | Where-Object { $_.type -eq 'file' -and "$($_.path)".StartsWith('/media/') } | ForEach-Object { "$($_.path)|$([long]$_.size)" })
    if (Compare-Object -ReferenceObject (@('') + $Expected) -DifferenceObject (@('') + $stored) -CaseSensitive) { throw 'The photo and audio files in the encrypted copy do not match the local files.' }
}

function Remove-ExpiredCopies([string]$Store) {
    Invoke-Restic 'Could not remove expired encrypted copies.' $Store 'forget', '--host', 'nowment', '--group-by', 'host', '--keep-within-daily', "${keepDailyDays}d", '--keep-within-weekly', "${keepWeeklyDays}d", '--prune' | Out-Null
    $oldest = "nowment-$([DateTime]::UtcNow.AddDays(-($keepLocalDays + 1)).ToString($stampFormat)).dump"
    Get-ChildItem -LiteralPath $backupDir -File |
        Where-Object { $_.Name -cmatch '^nowment-\d{8}-\d{9}\.dump$' -and [string]::CompareOrdinal($_.Name, $oldest) -lt 0 } |
        ForEach-Object { Remove-Item -LiteralPath $_.FullName }
}

if ($Setup) {
    $restic = Find-Restic
    Initialize-Store
    return
}

New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
try {
    $lock = [IO.FileStream]::new((Join-Path $backupDir 'backup.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None, 4096, [IO.FileOptions]::DeleteOnClose)
} catch {
    $reason = $_.Exception.GetBaseException()
    $message = if ($reason -is [IO.IOException]) { 'another backup is still running' } else { "could not lock the backup folder: $($reason.Message)" }
    if ($reason -isnot [IO.IOException]) { Send-Ping '/fail' }
    Write-Log "FAILED $message"
    throw $message
}

$started = $false
$cleaning = $false
try {
    $docker = Find-Tool 'docker' 'Programs/DockerDesktop/resources/bin/docker.exe'
    if (-not $Project) { $Project = Find-Project }
    $db = "$Project-db-1"
    $api = "$Project-api-1"
    $running = Invoke-Checked 'The Nowment database container was not found.' { & $docker inspect --format '{{.State.Running}}' $db }
    if ("$running".Trim() -ne 'true') {
        Invoke-Checked 'Could not start the Nowment database.' { & $docker start $db } | Out-Null
        $started = $true
    }
    $ready = $false
    for ($attempt = 0; $attempt -lt 30 -and -not $ready; $attempt++) {
        if ($attempt) { Start-Sleep -Seconds 1 }
        & $docker exec $db sh -c 'pg_isready -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
        $ready = $LASTEXITCODE -eq 0
    }
    if (-not $ready) { throw 'The Nowment database did not become ready.' }

    $cleaning = $true
    Remove-Leftovers
    $rowsBefore = Get-MediaRows
    Save-LocalCopies
    $rows = [Math]::Min($rowsBefore, (Get-MediaRows))
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $dump).Hash
    $files = @(Get-MediaFiles)

    $store = Get-Store
    if (-not (Test-Path -LiteralPath $passwordFile) -or -not (Test-Path -LiteralPath (Join-Path $store 'config'))) { throw 'The encrypted store or its password was not found. Run scripts\backup-postgres.ps1 once with -Setup.' }
    $restic = Find-Restic
    $snapshot = Save-EncryptedCopy $store
    Confirm-EncryptedCopy $store $snapshot $hash $files
    $items = @($files | Where-Object { $_ -notmatch '\.thumb\||/\.tmp-' }).Count
    if ($items -lt $rows) { throw "Found $items photo and audio files, but the database lists $rows. The copy was made and nothing was deleted." }
    Remove-ExpiredCopies $store

    Write-Log "OK $name $hash media=$($files.Count)"
    Send-Ping ''
    Write-Output "Backup encrypted and verified: $store"
} catch {
    Send-Ping '/fail'
    Write-Log "FAILED $name $($_.Exception.Message)"
    throw
} finally {
    $ErrorActionPreference = 'Continue'
    if ($cleaning) { Remove-Leftovers }
    if ($started) { & $docker stop $db | Out-Null }
    $lock.Dispose()
}
