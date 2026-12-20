<#
  FDStats-Upload.ps1 - Flying Donkeys Virtual Squadron

  Invia al sito le statistiche di volo scritte da FDStats.lua
  (cartella Saved Games\<server>\Logs\FD-Stats).

  - Manda solo i file nuovi o cambiati dall'ultimo invio: se non
    c'è niente di nuovo non usa la rete.
  - Ogni file è di pochi KB (circa 1 KB per giocatore).
  - Non installa nulla e non apre porte: fa solo una richiesta
    HTTPS verso Google Apps Script quando c'è un file da inviare.

  Uso (da PowerShell, nella cartella dello script):
    .\FDStats-Upload.ps1            invia ora i file nuovi
    .\FDStats-Upload.ps1 -Install   attiva l'invio automatico ogni 15 minuti
    .\FDStats-Upload.ps1 -Uninstall disattiva l'invio automatico

  Configurazione: FDStats-Upload.config.json nella stessa cartella
  (creato al primo avvio, vedi dcs-server/ISTRUZIONI-STATISTICHE.md).
#>

param(
  [switch]$Install,
  [switch]$Uninstall,
  [switch]$Task        # usato dall'attività pianificata: niente pausa finale
)

$ErrorActionPreference = 'Stop'

# Lanciato a mano (doppio clic / "Esegui con PowerShell") la finestra
# resterebbe aperta un istante: aspetta Invio per far leggere i messaggi
function Stop-Upload([int]$code) {
  if (-not $Task) {
    Write-Host ''
    Read-Host 'Premi Invio per chiudere' | Out-Null
  }
  exit $code
}

trap {
  Write-Host "ERRORE: $($_.Exception.Message)" -ForegroundColor Red
  Stop-Upload 3
}
$TaskName   = 'FD Stats Upload'
$ScriptPath = $MyInvocation.MyCommand.Path
$ScriptDir  = Split-Path -Parent $ScriptPath
$ConfigPath = Join-Path $ScriptDir 'FDStats-Upload.config.json'


# ---------- Attivazione / disattivazione automatica ----------

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Invio automatico disattivato."
  Stop-Upload 0
}

if ($Install) {
  # conhost --headless: nessuna finestra che compare ogni 15 minuti
  $arguments = "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ScriptPath`" -Task"
  $action    = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $arguments -WorkingDirectory $ScriptDir
  $trigger   = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
                 -RepetitionInterval (New-TimeSpan -Minutes 15)
  $settings  = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries `
                 -AllowStartIfOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) `
                 -MultipleInstances IgnoreNew

  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
    -Description 'Invia le statistiche di volo FDStats al sito Flying Donkeys' -Force | Out-Null

  Write-Host "Invio automatico attivato: ogni 15 minuti (attivita' '$TaskName' in Utilita' di pianificazione)."
  Stop-Upload 0
}


# ---------- Configurazione ----------

if (-not (Test-Path $ConfigPath)) {
  $template = [ordered]@{
    url       = 'INCOLLA QUI L''URL DELLA WEB APP APPS SCRIPT (quello del portale admin)'
    token     = 'INCOLLA QUI IL CODICE DI INVIO (proprieta'' STATS_UPLOAD_TOKEN)'
    statsDir  = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'Saved Games\DCS.dcs_serverrelease\Logs\FD-Stats'
  }
  $template | ConvertTo-Json | Set-Content -Path $ConfigPath -Encoding UTF8
  Write-Host "Creato $ConfigPath : aprilo con il Blocco note, compila url e token, poi rilancia lo script."
  Stop-Upload 1
}

$config = Get-Content -Path $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json

if ($config.url -notmatch '^https://script\.google\.com/' -or $config.token.Length -lt 20) {
  Write-Host "Configurazione incompleta in $ConfigPath (url o token mancanti)."
  Stop-Upload 1
}

$StatsDir  = $config.statsDir
$StatePath = Join-Path $StatsDir '.uploaded.txt'
$LogPath   = Join-Path $StatsDir 'upload.log'

if (-not (Test-Path $StatsDir)) {
  Write-Host "Cartella statistiche non trovata: $StatsDir"
  Stop-Upload 1
}


# ---------- Utilità ----------

function Write-UploadLog([string]$message) {
  $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $message
  Write-Host $line
  Add-Content -Path $LogPath -Value $line -Encoding UTF8

  # Tiene il log piccolo: ultime 500 righe
  $lines = @(Get-Content -Path $LogPath -Encoding UTF8)
  if ($lines.Count -gt 600) { $lines[-500..-1] | Set-Content -Path $LogPath -Encoding UTF8 }
}

# Stato: nome file -> impronta (SHA256) dell'ultima versione inviata
$state = @{}
if (Test-Path $StatePath) {
  foreach ($line in Get-Content -Path $StatePath -Encoding UTF8) {
    $parts = $line -split "`t"
    if ($parts.Count -eq 2) { $state[$parts[0]] = $parts[1] }
  }
}

function Save-UploadState {
  $state.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)`t$($_.Value)" } |
    Set-Content -Path $StatePath -Encoding UTF8
}


# ---------- Invio ----------

# Windows PowerShell 5.1 non usa TLS 1.2 di default
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$files = Get-ChildItem -Path $StatsDir -Filter '*.json' -File |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddSeconds(-30) } |   # non mentre FDStats sta scrivendo
  Sort-Object Name

$sent = 0
$failed = 0

foreach ($file in $files) {
  $hash = (Get-FileHash -Path $file.FullName -Algorithm SHA256).Hash
  if ($state[$file.Name] -eq $hash) { continue }             # già inviato così com'è
  if ($state[$file.Name] -eq "invalido:$hash") { continue }   # già segnalato come rotto

  $text = [IO.File]::ReadAllText($file.FullName, [Text.Encoding]::UTF8)

  try {
    $null = $text | ConvertFrom-Json
  } catch {
    # Segnalato una volta sola: se il file cambia viene riprovato
    $state[$file.Name] = "invalido:$hash"
    Save-UploadState
    Write-UploadLog "SALTATO $($file.Name): non è un JSON valido"
    continue
  }

  $body = @{
    action  = 'uploadServerStats'
    token   = $config.token
    payload = @{ fileText = $text }
  } | ConvertTo-Json -Compress -Depth 4

  try {
    $web = Invoke-WebRequest -Uri $config.url -Method Post -UseBasicParsing `
      -ContentType 'application/json; charset=utf-8' `
      -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 120

    # La risposta è UTF-8: decodificata a mano per non rovinare gli accenti
    $reader = New-Object IO.StreamReader($web.RawContentStream, [Text.Encoding]::UTF8)
    $response = $reader.ReadToEnd() | ConvertFrom-Json

    if ($response.ok) {
      $state[$file.Name] = $hash
      Save-UploadState
      $sent++

      $msg = "INVIATO $($file.Name): $($response.data.imported) piloti importati"
      if ($response.data.unknown.Count) { $msg += "; da abbinare nel portale: " + ($response.data.unknown -join ', ') }
      Write-UploadLog $msg
    } else {
      $failed++
      Write-UploadLog "ERRORE $($file.Name): $($response.error)"
    }
  } catch {
    $failed++
    Write-UploadLog "ERRORE $($file.Name): $($_.Exception.Message)"
  }
}

if ($sent -eq 0 -and $failed -eq 0) { Write-Host 'Nessun file nuovo da inviare.' }
if ($failed -gt 0) { Stop-Upload 2 }
Stop-Upload 0
