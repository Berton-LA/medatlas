<#
.SYNOPSIS
  Registers or removes a daily Windows Task Scheduler job for MedAtlas ee-class LocalFolder sync.
  Defaults to once daily at 07:00 local time. Runs locally under the current user account (NT$0).
#>
param(
  [ValidateSet("Install", "Disable", "Remove")]
  [string]$Action = "Install",
  [string]$Time = "07:00",
  [string]$CourseId = "biochem2",
  [string]$WatchDir = "$HOME\MedAtlas_Inbox"
)

$TaskName = "MedAtlas_eeClass_DailySync"
$WorkerRoot = Split-Path -Parent $PSScriptRoot

if ($Action -eq "Remove") {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Output "Removed scheduled task: $TaskName"
  exit 0
}

if ($Action -eq "Disable") {
  Disable-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Write-Output "Disabled scheduled task: $TaskName"
  exit 0
}

$PythonExe = (Get-Command python -ErrorAction Stop).Source
$CmdArgs = "-c `"from medatlas_worker.eeclass_sync_service import EeClassSyncService; from medatlas_worker.connectors import LocalFolderConnector; svc=EeClassSyncService('./private_data/medatlas_sync.sqlite3','./private_data/sync_storage'); svc.sync_course('$CourseId','$CourseId',LocalFolderConnector('$WatchDir'))`""

$TaskAction = New-ScheduledTaskAction -Execute $PythonExe -Argument $CmdArgs -WorkingDirectory $WorkerRoot
$TaskTrigger = New-ScheduledTaskTrigger -Daily -At $Time
$TaskSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

Register-ScheduledTask -TaskName $TaskName -Action $TaskAction -Trigger $TaskTrigger -Settings $TaskSettings -Force
Write-Output "Installed daily scheduled task '$TaskName' at $Time (StartWhenAvailable enabled for boot catch-up)."
