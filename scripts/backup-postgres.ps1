param([Parameter(Mandatory = $true)][string]$Destination)

$ErrorActionPreference = 'Stop'
$docker = Join-Path $env:LOCALAPPDATA 'Programs/DockerDesktop/resources/bin/docker.exe'
$container = 'daybook-self-db-1'
$backupDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'data/backups'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$log = Join-Path $backupDir 'backup.log'
$stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmssfff')
$name = "daybook-$stamp.dump"
$local = Join-Path $backupDir $name
$partial = "$local.partial"
$containerDump = "/tmp/$name"
$started = $false

try {
    $running = (& $docker inspect --format '{{.State.Running}}' $container).Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Daybook database container was not found.' }
    if ($running -ne 'true') {
        & $docker start $container | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not start the Daybook database.' }
        $started = $true
    }

    $ready = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        & $docker exec $container sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"' *> $null
        if ($LASTEXITCODE -eq 0) { $ready = $true; break }
        Start-Sleep -Seconds 1
    }
    if (-not $ready) { throw 'Daybook database did not become ready.' }

    & $docker exec $container sh -c ('pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f ' + $containerDump)
    if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed.' }
    & $docker cp "${container}:$containerDump" $partial
    if ($LASTEXITCODE -ne 0) { throw 'Could not copy the dump from Docker.' }
    Move-Item -LiteralPath $partial -Destination $local

    if (-not (Test-Path -LiteralPath $Destination -PathType Container)) { throw 'Backup destination is unavailable.' }
    $destinationPath = (Resolve-Path -LiteralPath $Destination).Path.TrimEnd('\')
    $repository = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path.TrimEnd('\')
    if ($destinationPath -eq $repository -or $destinationPath.StartsWith($repository + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Backup destination must be outside the repository.' }
    $remote = Join-Path $destinationPath $name
    if (Test-Path -LiteralPath $remote) { throw 'Backup already exists at the destination.' }
    $remotePartial = "$remote.partial"
    Copy-Item -LiteralPath $local -Destination $remotePartial
    $sourceHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $local).Hash
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $remotePartial).Hash -ne $sourceHash) { throw 'Copied backup hash did not match.' }
    Move-Item -LiteralPath $remotePartial -Destination $remote
    Add-Content -LiteralPath $log -Value "$([DateTime]::Now.ToString('s')) OK $name $sourceHash"
    Write-Output "Backup copied and verified: $remote"
} catch {
    Add-Content -LiteralPath $log -Value "$([DateTime]::Now.ToString('s')) FAILED $name $($_.Exception.Message)"
    throw
} finally {
    & $docker exec $container rm -f $containerDump *> $null
    if ($started) { & $docker stop $container | Out-Null }
    if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial }
    if ($remotePartial -and (Test-Path -LiteralPath $remotePartial)) { Remove-Item -LiteralPath $remotePartial }
}
