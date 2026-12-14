# MedAtlas Windows Local AI Hardware Detector & Official Ollama Model Recommender
# Run in PowerShell on your Windows PC:
#   powershell -ExecutionPolicy Bypass -File .\packages\win-worker\scripts\detect_windows_ai_hardware.ps1

$ErrorActionPreference = "SilentlyContinue"

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " MedAtlas Windows Local AI (Ollama) 硬體檢測工具 (NT$0)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

# 1. CPU
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
Write-Host "`n[CPU]" -ForegroundColor Yellow
Write-Host "  Model   : $($cpu.Name)"
Write-Host "  Cores   : $($cpu.NumberOfCores) physical / $($cpu.NumberOfLogicalProcessors) logical"

# 2. RAM
$cs = Get-CimInstance Win32_ComputerSystem
$os = Get-CimInstance Win32_OperatingSystem
$totalRamGB = [math]::Round($cs.TotalPhysicalMemory / 1GB, 2)
$freeRamGB  = [math]::Round($os.FreePhysicalMemory / 1MB, 2)
Write-Host "`n[RAM]" -ForegroundColor Yellow
Write-Host "  Total   : $totalRamGB GB"
Write-Host "  Free    : $freeRamGB GB"

# 3. GPU & VRAM (prefer nvidia-smi for exact >4GB VRAM; fallback to WMI)
Write-Host "`n[GPU & VRAM]" -ForegroundColor Yellow
$vramGB = 0.0
$nvidiaSmi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($nvidiaSmi) {
    $nvOut = & nvidia-smi --query-gpu=name,memory.total,memory.free --format=csv,noheader,nounits
    foreach ($line in $nvOut) {
        $parts = $line -split ","
        if ($parts.Length -ge 3) {
            $gpuName = $parts[0].Trim()
            $totMB = [double]$parts[1].Trim()
            $freeMB = [double]$parts[2].Trim()
            $totGB = [math]::Round($totMB / 1024, 2)
            if ($totGB -gt $vramGB) { $vramGB = $totGB }
            Write-Host "  NVIDIA  : $gpuName | VRAM Total: $totGB GB | Free: $([math]::Round($freeMB/1024,2)) GB"
        }
    }
} else {
    $gpus = Get-CimInstance Win32_VideoController
    foreach ($g in $gpus) {
        $ramVal = if ($g.AdapterRAM) { [math]::Round($g.AdapterRAM / 1GB, 2) } else { 0 }
        if ($ramVal -gt $vramGB) { $vramGB = $ramVal }
        Write-Host "  GPU     : $($g.Name) (WMI Reported RAM: $ramVal GB)"
    }
}

# 4. Ollama status
Write-Host "`n[Ollama]" -ForegroundColor Yellow
$ollamaCmd = Get-Command ollama -ErrorAction SilentlyContinue
if ($ollamaCmd) {
    Write-Host "  Installed: YES ($(& ollama --version))"
} else {
    Write-Host "  Installed: NO -> 官方安裝指令：winget install Ollama.Ollama"
    Write-Host "             或官方網站下載：https://ollama.com/download/windows"
}

# 5. Free Model Recommendation
Write-Host "`n[免費本機模型建議（繁中＋醫學英文表現優先）]" -ForegroundColor Green
if ($vramGB -ge 12) {
    Write-Host "  級別 A (GPU VRAM >= 12 GB):"
    Write-Host "    文字主力：ollama pull qwen2.5:14b-instruct"
    Write-Host "    圖表視覺：ollama pull qwen2.5vl:7b"
} elseif ($vramGB -ge 6) {
    Write-Host "  級別 B (GPU VRAM 6–11 GB):"
    Write-Host "    文字主力：ollama pull qwen2.5:7b-instruct"
    Write-Host "    圖表視覺：ollama pull qwen2.5vl:3b   (或 gemma3:4b)"
} elseif ($totalRamGB -ge 16) {
    Write-Host "  級別 C (CPU / 4GB VRAM + RAM >= 16 GB):"
    Write-Host "    文字主力：ollama pull qwen2.5:3b-instruct"
    Write-Host "    圖表視覺：ollama pull gemma3:4b"
} else {
    Write-Host "  級別 D (輕量 CPU / RAM 8 GB):"
    Write-Host "    文字主力：ollama pull qwen2.5:1.5b"
}

Write-Host "`n完成後請執行 start_ollama_private.ps1 安全啟動本機 Ollama（嚴禁對公網開放）。" -ForegroundColor Cyan
