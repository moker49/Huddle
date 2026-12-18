[CmdletBinding()]
param(
    [string]$ContainerName = 'huddle-pocketbase',
    [string]$VolumeName = 'huddle-pocketbase-data',
    [int]$Port = 8090
)
$ErrorActionPreference = 'Stop'
function Invoke-Docker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "Docker failed (exit code $LASTEXITCODE)." }
}
if ($Port -lt 1 -or $Port -gt 65535) { throw 'Port must be between 1 and 65535.' }
$image = 'huddle-pocketbase:deployment-' + [DateTime]::UtcNow.ToString('yyyyMMddHHmmss')
$previous = "$ContainerName-previous"
Push-Location $PSScriptRoot
try {
    Invoke-Docker build --tag $image .
    & docker container inspect $previous *> $null
    if ($LASTEXITCODE -eq 0) { throw "Container $previous already exists. Resolve it before deploying." }
    & docker container inspect $ContainerName *> $null
    $hadPrevious = $LASTEXITCODE -eq 0
    if ($hadPrevious) {
        Invoke-Docker stop $ContainerName
        Invoke-Docker rename $ContainerName $previous
    }
    try {
        Invoke-Docker run -d --name $ContainerName --restart unless-stopped -p "127.0.0.1:${Port}:8090" -v "${VolumeName}:/pb_data" $image
        Start-Sleep -Seconds 3
        $running = & docker inspect --format '{{.State.Running}}' $ContainerName
        if ($LASTEXITCODE -ne 0 -or $running -ne 'true') { throw 'PocketBase container did not remain running. Check docker logs.' }
    } catch {
        & docker logs $ContainerName 2>&1 | Out-Host
        & docker rm -f $ContainerName 2>&1 | Out-Host
        if ($hadPrevious) {
            & docker rename $previous $ContainerName
            & docker start $ContainerName
        }
        throw
    }
    if ($hadPrevious) { Invoke-Docker rm $previous }
    Write-Host "PocketBase is running at http://127.0.0.1:$Port. View startup output with: docker logs $ContainerName"
} finally {
    Pop-Location
}
