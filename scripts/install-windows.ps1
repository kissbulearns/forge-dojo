<#
.SYNOPSIS
  Registers Forge Dojo as a startup task that runs under a service account.

.DESCRIPTION
  Run from an elevated PowerShell on the server, in the extracted release folder.
  It creates one Task Scheduler entry, \Forge\Forge Dojo, and nothing else. It does not open a
  firewall port and does not touch IIS. The console output goes to -Log (by default logs\forge-dojo.log
  next to the app folder).

  The service account needs: read on the app folder, read/write on dataDir, read on the secrets file.
  For Windows sign-in the server must be joined to the domain (or reach a domain controller).
  If python.enabled is true, scripts that learners generate run as this account: keep it least-privilege.

  Not yet exercised on a real server by the author. Read it before you run it.

.EXAMPLE
  .\scripts\install-windows.ps1 -Config D:\ForgeDojo\dojo.config.json -User 'CORP\svc-forge-dojo'

.EXAMPLE
  .\scripts\install-windows.ps1 -Uninstall
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$Config,
  [string]$User,
  [string]$Node = (Get-Command node -ErrorAction SilentlyContinue).Source,
  [string]$Log,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $root 'dist\dojo.cjs'
$folder = '\Forge\'
$name = 'Forge Dojo'
if (-not $Log) { $Log = Join-Path (Split-Path -Parent $root) 'logs\forge-dojo.log' }

if ($Uninstall) {
  if (Get-ScheduledTask -TaskPath $folder -TaskName $name -ErrorAction SilentlyContinue) {
    if ($PSCmdlet.ShouldProcess($name, 'Unregister scheduled task')) {
      Stop-ScheduledTask -TaskPath $folder -TaskName $name -ErrorAction SilentlyContinue
      Unregister-ScheduledTask -TaskPath $folder -TaskName $name -Confirm:$false
      Write-Host "Removed $folder$name"
    }
  }
  return
}

if (-not $Config -or -not $User) { throw 'Pass -Config <path to dojo.config.json> and -User <DOMAIN\service-account>.' }
if (-not $Node) { throw 'Node.js was not found. Install Node.js 20 or later first.' }
if (-not (Test-Path $entry)) { throw "dist\dojo.cjs not found under $root." }
if (-not (Test-Path $Config)) { throw "Config file not found: $Config" }

New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Log) | Out-Null
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"`"$Node`" `"$entry`" start --config `"$Config`" >> `"$Log`" 2>&1`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable
if ($PSCmdlet.ShouldProcess($name, "Register scheduled task running as $User")) {
  $cred = Get-Credential -UserName $User -Message "Password for $User (used by Task Scheduler to run Forge Dojo)"
  Register-ScheduledTask -TaskPath $folder -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
    -User $User -Password $cred.GetNetworkCredential().Password -RunLevel Limited -Force | Out-Null
  Write-Host "Registered $folder$name as $User (log: $Log)"
}

Write-Host ''
Write-Host 'Next steps (not done by this script):'
Write-Host "  1. Start the task (or restart the server): Start-ScheduledTask -TaskPath $folder -TaskName `"$name`""
Write-Host '  2. Ask your network team for an inbound rule on the port, limited to the office subnet.'
Write-Host '  3. Sign in with an account listed in auth.admins and check the Admin page (AI status, caps).'
