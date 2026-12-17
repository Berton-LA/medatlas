param([Parameter(Mandatory)][ValidatePattern('^[a-p]{32}$')][string]$ExtensionId,[string]$Lib='',[string]$SpeechModel='')
$ErrorActionPreference='Stop'
$python=(Get-Command python.exe).Source
$hostRoot=Join-Path $env:LOCALAPPDATA 'MedAtlasEEClass/host'
$key='HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.medatlas.winworker'
$manifest=Join-Path $hostRoot 'com.medatlas.winworker.json'
if((Test-Path $key) -and (Get-Item $key).GetValue('') -ne $manifest){throw 'Another host is registered. Kept unchanged.'}
New-Item -Path $hostRoot -ItemType Directory -Force|Out-Null
$launcher=Join-Path $hostRoot 'run.cmd'
$script=Join-Path $PSScriptRoot 'native_eeclass.py'
if(![System.Text.Encoding]::ASCII.GetString([System.Text.Encoding]::ASCII.GetBytes($script)).Equals($script)){throw 'Use an ASCII-only installation path'}
if(($SpeechModel+$Lib+$script) -match '[%"&|<>^!]'){throw 'Unsupported launcher path'}
if($SpeechModel -and !(Test-Path (Join-Path $SpeechModel 'model.bin'))){throw 'Missing local model'}
@('@echo off',('set "MEDATLAS_WHISPER_MODEL='+$SpeechModel+'"'),('set "PYTHONPATH='+$Lib+'"'),('"'+$python+'" -B -u "'+$script+'"'))|Set-Content $launcher -Encoding ascii
$control=Join-Path $PSScriptRoot 'speech_control.py'
@('@echo off',('set "MEDATLAS_WHISPER_MODEL='+$SpeechModel+'"'),('set "PYTHONPATH='+$Lib+'"'),('"'+$python+'" -B "'+$control+'" %*'))|Set-Content (Join-Path $hostRoot 'speech.cmd') -Encoding ascii
$origins=@("chrome-extension://$ExtensionId/")
if(Test-Path $manifest){
 $previous=Get-Content $manifest -Raw|ConvertFrom-Json
 if($previous.allowed_origins -notcontains $origins[0]){throw 'Existing installation uses a different ID.'}
}
@{name='com.medatlas.winworker';description='MedAtlas ee-class native import';path=$launcher;type='stdio';allowed_origins=$origins}|ConvertTo-Json|Set-Content $manifest -Encoding utf8NoBOM
New-Item -Path $key -Force|Out-Null
Set-Item -Path $key -Value $manifest
(Get-Item $key).GetValue('')
