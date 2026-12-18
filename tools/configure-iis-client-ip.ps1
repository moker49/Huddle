[CmdletBinding(SupportsShouldProcess = $true)]
param([Parameter(Mandatory = $true)][string]$WebConfig)

$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this script in an elevated PowerShell window on the IIS server.'
}
if (-not (Test-Path -LiteralPath $WebConfig -PathType Leaf)) {
    throw "IIS web.config not found: $WebConfig. Supply -WebConfig with its local path."
}
$appcmd = Join-Path $env:windir 'System32\inetsrv\appcmd.exe'
if (-not (Test-Path -LiteralPath $appcmd -PathType Leaf)) { throw 'IIS appcmd.exe not found.' }

$xml = [xml](Get-Content -LiteralPath $WebConfig -Raw)
$rule = $xml.SelectSingleNode('/configuration/system.webServer/rewrite/rules/rule[@name="Proxy API to PocketBase"]')
if (-not $rule -or $rule.action.url -ne 'http://127.0.0.1:8090/{R:0}') {
    throw 'Expected the Huddle API proxy rule targeting 127.0.0.1:8090; no changes made.'
}
$variable = 'HTTP_X_HUDDLE_CLIENT_IP'
$variables = $rule.SelectSingleNode('serverVariables')
if (-not $variables) {
    $variables = $xml.CreateElement('serverVariables')
    [void]$rule.InsertBefore($variables, $rule.SelectSingleNode('action'))
}
$entry = $variables.SelectSingleNode("set[@name='$variable']")
if (-not $entry) {
    $entry = $xml.CreateElement('set')
    [void]$variables.AppendChild($entry)
}
$entry.SetAttribute('name', $variable)
$entry.SetAttribute('value', '{REMOTE_ADDR}')
$entry.SetAttribute('replace', 'true')

if ($PSCmdlet.ShouldProcess($WebConfig, 'Allow the IIS rewrite variable and set the API proxy client IP header')) {
    $existing = & $appcmd list config /section:system.webServer/rewrite/allowedServerVariables /config:* /xml
    if ($LASTEXITCODE -ne 0) { throw 'Could not read IIS allowed server variables.' }
    if (-not ($existing -match [regex]::Escape($variable))) {
        & $appcmd set config '-section:system.webServer/rewrite/allowedServerVariables' "/+[name='$variable']" '/commit:apphost'
        if ($LASTEXITCODE -ne 0) { throw 'Could not allow the IIS server variable; web.config was not changed.' }
    }
    $backup = "$WebConfig.before-client-ip-$(Get-Date -Format yyyyMMddHHmmss).bak"
    Copy-Item -LiteralPath $WebConfig -Destination $backup
    $xml.Save($WebConfig)
    Write-Host "Updated IIS proxy rule. Backup: $backup"
    Write-Host 'Next: verify IIS passes its real client IP and overwrites a forged X-Huddle-Client-IP header before enabling it in PocketBase.'
}
