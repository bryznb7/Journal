param(
    [Parameter(Mandatory = $true, ParameterSetName = 'Move')][string]$Destination,
    [Parameter(ParameterSetName = 'Move')][string]$ConfigDir = (Join-Path $HOME '.nowment'),
    [Parameter(Mandatory = $true, ParameterSetName = 'Rollback')][switch]$Rollback,
    [ValidatePattern('^[a-z0-9][a-z0-9_-]*$')][string]$OldProject = 'daybook-self',
    [ValidatePattern('^[a-z0-9][a-z0-9_-]*$')][string]$NewProject = 'nowment-self'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$OutputEncoding = [Text.Encoding]::ASCII
$latin1 = [Text.Encoding]::GetEncoding(28591)

$repository = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path
$settings = Join-Path $repository 'deploy/.env'
$savedSettings = Join-Path $repository "data/$OldProject.env"
$backupDir = Join-Path $repository 'data/backups'
$oldDb = "$OldProject-db-1"
$oldApi = "$OldProject-api-1"
$newDb = "$NewProject-db-1"
$oldPostgres = "${OldProject}_daybook-postgres"
$oldMedia = "${OldProject}_daybook-media"
$newPostgres = "${NewProject}_nowment-postgres"
$newMedia = "${NewProject}_nowment-media"
$newMail = "${NewProject}_nowment-mail"
$steps = 'check the old stack', 'build the new images', 'stop the old app', 'back up the old stack', 'convert the settings file', 'restore the backup into the new database', 'copy the photo and audio files', 'compare the copies', 'remove the old containers'

$step = 0
$undo = $false
$settingsCopied = $false
$newStackMade = $false
$running = @()
$dump = ''
$failure = ''

function Invoke-Docker([string]$Failure, [string[]]$Arguments, [string]$InputText) {
    $ErrorActionPreference = 'Continue'
    if ($InputText) { $output = $InputText | & $docker @Arguments 2>$null } else { $output = & $docker @Arguments 2>$null }
    if ($LASTEXITCODE -ne 0) { throw $Failure }
    $output
}

function Invoke-Compose([string]$Failure, [string]$Project, [string[]]$Arguments) {
    $files = '-f', (Join-Path $repository 'deploy/compose.yaml'), '-f', (Join-Path $repository 'deploy/compose.self.yaml')
    Invoke-Docker $Failure (@('compose', '-p', $Project) + $files + $Arguments)
}

function Invoke-Step([scriptblock]$Action) {
    $script:step++
    Write-Host "Step $step of $($steps.Count): $($steps[$step - 1])"
    . $Action
}

function Connect-Docker {
    $found = Get-Command docker -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $script:docker = if ($found) { $found.Source } else { Join-Path $env:LOCALAPPDATA 'Programs/DockerDesktop/resources/bin/docker.exe' }
    if (-not (Test-Path -LiteralPath $docker)) { throw 'Docker is not installed.' }
    Invoke-Docker 'Docker is not running. Start Docker Desktop and wait until it is ready.' @('info') | Out-Null
}

function Get-Containers([string]$Project, [switch]$All) {
    $arguments = @('ps', '--filter', "label=com.docker.compose.project=$Project", '--format', '{{.Names}}')
    if ($All) { $arguments += '-a' }
    @(Invoke-Docker 'Could not list the containers.' $arguments)
}

function Get-Volumes {
    @(Invoke-Docker 'Could not list the volumes.' @('volume', 'ls', '--format', '{{.Name}}'))
}

function Confirm-OldVolumes([string[]]$Volumes) {
    foreach ($name in $oldPostgres, $oldMedia) {
        if ($Volumes -notcontains $name) { throw "The old volume $name was not found." }
    }
}

function Confirm-FreeSpace {
    $used = [long]0
    foreach ($place in @($oldDb, '/var/lib/postgresql'), @($oldApi, '/data/media')) {
        $line = Invoke-Docker 'Could not measure the old volumes.' @('exec', $place[0], 'du', '-sk', $place[1]) | Select-Object -Last 1
        $used += [long]("$line" -split '\s+')[0] * 1KB
    }
    $needed = 2 * $used + 3GB
    $line = Invoke-Docker 'Could not measure the free disk space in Docker.' @('exec', $oldDb, 'df', '-Pk', '/var/lib/postgresql') | Select-Object -Last 1
    $free = @{ 'the Docker disk' = [long]("$line" -split '\s+')[3] * 1KB }
    foreach ($folder in $repository, $env:LOCALAPPDATA) {
        if (-not $folder) { continue }
        $drive = [IO.Path]::GetPathRoot($folder)
        $free["drive $drive"] = ([IO.DriveInfo]::new($drive)).AvailableFreeSpace
    }
    foreach ($place in $free.Keys) {
        if ($free[$place] -lt $needed) { throw "Not enough free disk space on ${place}: the move needs $([Math]::Ceiling($needed / 1GB)) GB, and $([Math]::Floor($free[$place] / 1GB)) GB is free." }
    }
}

function Confirm-Start {
    Connect-Docker
    $volumes = Get-Volumes
    Confirm-OldVolumes $volumes
    if (Get-Containers $NewProject -All) { throw "$NewProject already has containers, so a move has started before. Follow the rollback steps first." }
    $made = @($newPostgres, $newMedia, $newMail | Where-Object { $volumes -contains $_ })
    if ($made) { throw "New volumes already exist. When they are left from a move you rolled back, delete them first: docker volume rm $($made -join ' ')" }
    if (Test-Path -LiteralPath $savedSettings) { throw "$savedSettings is left from a move that did not finish. Run this script with -Rollback, which puts the old settings back, then start again." }
    $script:running = Get-Containers $OldProject
    if ($running -notcontains $oldDb -or $running -notcontains $oldApi) {
        $stopped = @(Get-Containers $OldProject -All | Where-Object { $_ -ne "$OldProject-migrate-1" })
        if (-not $stopped) { throw "$OldProject has no containers. Check out v1.0.3 and run start.cmd, then check out the new release and start again." }
        throw "$OldProject is not running. Start it first: docker start $($stopped -join ' ')"
    }
    $version = Invoke-Docker 'Could not read the migration of the old database.' @('exec', $oldDb, 'sh', '-c', 'psql -X -U $POSTGRES_USER -d $POSTGRES_DB -At -c ''SELECT version, dirty FROM schema_migrations''')
    if ("$version".Trim() -ne '21|f') { throw 'The old database is not at migration 21, the last one of v1.0.3, so there would be no way back.' }
    Confirm-FreeSpace
}

function Stop-OldApp {
    $names = @('proxy', 'web', 'api' | ForEach-Object { "$OldProject-$_-1" } | Where-Object { $running -contains $_ })
    Invoke-Docker 'Could not stop the old app.' (@('stop') + $names) | Out-Null
}

function Save-Backup {
    $log = Join-Path $backupDir 'backup.log'
    $before = if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 1 }
    & (Join-Path $PSScriptRoot 'backup-postgres.ps1') -Destination $Destination -Project $OldProject -ConfigDir $ConfigDir | Out-Null
    $last = if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 1 }
    if ($last -eq $before -or $last -cnotmatch '^\S+ OK (nowment-\d{8}-\d{9}\.dump) ([0-9A-F]{64}) media=\d+$') { throw 'The backup did not log a good run.' }
    $script:dump = Join-Path $backupDir $Matches[1]
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $dump).Hash -ne $Matches[2]) { throw 'The dump does not match the hash in the backup log.' }
}

function Convert-Settings([string]$Text) {
    $shape = '^((?:\u00EF\u00BB\u00BF)?[ \t]*(?:export[ \t]+)?)(DAYBOOK_|NOWMENT_|POSTGRES_)(\w+)([ \t]*=[ \t]*)([^\r\n]*)'
    $blank = '^\s*(?:(?:""|'''')\s*(?:#.*)?)?$'
    $lines = $Text -split '(?<=\n)'
    $old = @{}
    $new = @{}
    foreach ($line in $lines) {
        if ($line -cnotmatch $shape) { continue }
        if ($Matches[2] -ceq 'DAYBOOK_') { $old[$Matches[3]] = $true }
        if ($Matches[2] -ceq 'NOWMENT_') { $key = $Matches[3]; if ($Matches[5] -notmatch $blank) { $new[$key] = $true } }
    }
    $converted = foreach ($line in $lines) {
        if ($line -cnotmatch $shape) { $line; continue }
        $key = $Matches[3]
        $rest = $line.Substring($Matches[1].Length + $Matches[2].Length)
        if ($Matches[2] -ceq 'POSTGRES_' -and $key -cin 'DB', 'USER') { "$($Matches[1])POSTGRES_$key=nowment$($line.Substring($Matches[0].Length))" }
        elseif ($Matches[2] -ceq 'DAYBOOK_') { if (-not $new[$key]) { "$($Matches[1])NOWMENT_$rest" } }
        elseif ($Matches[2] -cne 'NOWMENT_' -or $new[$key] -or -not $old[$key]) { $line }
    }
    -join $converted
}

function Update-Settings {
    if (-not (Test-Path -LiteralPath $settings)) { return }
    $script:settingsCopied = $true
    [IO.File]::Copy($settings, $savedSettings)
    [IO.File]::WriteAllBytes($settings, $latin1.GetBytes((Convert-Settings $latin1.GetString([IO.File]::ReadAllBytes($settings)))))
}

function Restore-Settings {
    if (-not (Test-Path -LiteralPath $savedSettings)) { return }
    if ((Get-FileHash -LiteralPath $savedSettings).Hash -ne (Get-FileHash -LiteralPath $settings).Hash) { [IO.File]::Copy($savedSettings, $settings, $true) }
    Remove-Item -LiteralPath $savedSettings -Force
}

function Restore-Database {
    $script:newStackMade = $true
    Invoke-Compose 'Could not start the new database.' $NewProject @('up', '-d', '--no-deps', 'db') | Out-Null
    for ($attempt = 1; ; $attempt++) {
        try {
            Invoke-Docker 'The new database did not become ready.' @('exec', $newDb, 'sh', '-c', 'pg_isready -q -h 127.0.0.1 -U $POSTGRES_USER -d $POSTGRES_DB') | Out-Null
            break
        } catch {
            if ($attempt -ge 90) { throw }
            Start-Sleep -Seconds 1
        }
    }
    Invoke-Docker 'Could not copy the dump into the new database container.' @('cp', $dump, "${newDb}:/tmp/move.dump") | Out-Null
    Invoke-Docker 'The dump could not be restored.' @('exec', $newDb, 'sh', '-c', 'pg_restore -U $POSTGRES_USER -d $POSTGRES_DB --single-transaction --exit-on-error --no-owner --no-acl /tmp/move.dump && rm /tmp/move.dump') | Out-Null
}

function Invoke-OnVolume([string]$Failure, [string[]]$Mounts, [string]$Command) {
    $volumes = $Mounts | ForEach-Object { '-v', $_ }
    Invoke-Docker $Failure (@('run', '--rm', '--network', 'none', '--user', '0', '--entrypoint', 'sh') + $volumes + @("$NewProject-api", '-c', $Command))
}

function Copy-Media {
    Invoke-Compose 'Could not make the new media volume.' $NewProject @('up', '--no-start', '--no-deps', 'api') | Out-Null
    Invoke-OnVolume 'Could not copy the photo and audio files.' @("${oldMedia}:/old:ro", "${newMedia}:/new") 'cp -a /old/. /new/' | Out-Null
}

function Get-DatabaseLines([string]$Container) {
    $sql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'move-compare.sql'))
    @(Invoke-Docker 'Could not read a database for the comparison.' @('exec', '-i', $Container, 'sh', '-c', 'psql -X -q -At -v ON_ERROR_STOP=1 -U $POSTGRES_USER -d $POSTGRES_DB') $sql)
}

function Get-MediaLines([string]$Volume) {
    @(Invoke-OnVolume 'Could not read the photo and audio files for the comparison.' @("${Volume}:/media:ro") 'cd /media && find . -exec stat -c ''%u:%g %a %n'' {} + && find . -type f -print0 | xargs -0 -r sha256sum')
}

function Test-SameLines([string]$Label, [string[]]$Old, [string[]]$New) {
    $same = -not (Compare-Object -ReferenceObject (@('') + $Old) -DifferenceObject (@('') + $New) -CaseSensitive)
    Write-Host "  ${Label}: $(if ($same) { 'match' } else { 'mismatch' })"
    $same
}

function Compare-Copies {
    $old = Get-DatabaseLines $oldDb
    $new = Get-DatabaseLines $newDb
    $oldTables, $oldSequences = $old.Where({ $_.StartsWith('table|') }, 'Split')
    $newTables, $newSequences = $new.Where({ $_.StartsWith('table|') }, 'Split')
    if (-not $oldTables.Count) { throw 'The comparison found no tables.' }
    $rows = [long]0
    foreach ($line in $oldTables) { $rows += [long]$line.Split('|')[2] }
    $oldFiles = Get-MediaLines $oldMedia
    $newFiles = Get-MediaLines $newMedia
    $files = @($oldFiles -cmatch '^[0-9a-f]{64} ').Count
    $results = @(
        Test-SameLines "Tables: $($oldTables.Count), rows: $rows" $oldTables $newTables
        Test-SameLines "Sequences: $($oldSequences.Count)" $oldSequences $newSequences
        Test-SameLines "Photo and audio files: $files" $oldFiles $newFiles
    )
    if ($results -contains $false) { throw 'The copies do not match.' }
}

function Remove-OldContainers {
    $names = (Get-Containers $OldProject -All) -join ' '
    Invoke-Compose "The journal has moved, but the old containers are still there. Remove them by hand: docker rm -f $names" $OldProject @('down', '--remove-orphans') | Out-Null
}

function Undo-Move {
    Write-Host 'Bringing the old stack back.'
    $left = @()
    if ($newStackMade) {
        try { Invoke-Compose 'down' $NewProject @('down', '--remove-orphans', '-v') | Out-Null } catch { $left += "Remove the containers of $NewProject in Docker Desktop, then run: docker volume rm $newPostgres $newMedia" }
    }
    if ($settingsCopied) {
        try { Restore-Settings } catch { $left += "Copy $savedSettings over $settings, then delete the copy." }
    }
    try { Invoke-Docker 'start' (@('start') + $running) | Out-Null } catch { $left += "Run: docker start $($running -join ' ')" }
    if ($left) { Write-Host "Some of it did not work. Do this by hand:`n$($left -join "`n")" } else { Write-Host 'The old stack is running again.' }
}

if ($Rollback) {
    try {
        Connect-Docker
        Confirm-OldVolumes (Get-Volumes)
        Invoke-Compose "Could not take $NewProject down." $NewProject @('down', '--remove-orphans') | Out-Null
        if ((Test-Path -LiteralPath $settings) -and -not (Test-Path -LiteralPath $savedSettings)) { Write-Host "$savedSettings was not found, so $settings stays as it is. v1.0.3 needs the old names in it." }
        Restore-Settings
    } catch {
        Write-Host "The rollback failed. $($_.Exception.Message)"
        exit 1
    }
    Write-Host "$NewProject is down and its volumes are kept. Now check out v1.0.3 and run start.cmd."
    exit 0
}

try {
    Invoke-Step { Confirm-Start }
    Invoke-Step { Invoke-Compose "Could not build the new images. To see why, run: docker compose -p $NewProject -f deploy/compose.yaml build" $NewProject @('build') | Out-Null }
    $undo = $true
    Invoke-Step { Stop-OldApp }
    Invoke-Step { Save-Backup }
    Invoke-Step { Update-Settings }
    Invoke-Step { Restore-Database }
    Invoke-Step { Copy-Media }
    Invoke-Step { Compare-Copies }
    $undo = $false
    Invoke-Step { Remove-OldContainers }
} catch {
    $failure = $_.Exception.Message
} finally {
    if ($undo) { Undo-Move }
}
if ($failure) {
    Write-Host "Step $step failed: $($steps[$step - 1]). $failure"
    exit 1
}
Write-Host 'The data move is done. Run start.cmd now, and check your journal before you write anything.'
Write-Host "Delete the old volumes and $savedSettings by $([DateTime]::Now.AddDays(8).ToString('yyyy-MM-dd')), after a test restore."
