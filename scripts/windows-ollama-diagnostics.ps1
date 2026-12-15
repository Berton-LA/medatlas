<#
.SYNOPSIS
  MedAtlas — Windows Read-Only Hardware & Ollama GPU Acceleration Diagnostics
  (Zero system modifications, zero downloads, zero admin rights required)

.DESCRIPTION
  Inspects Windows CPU, RAM, GPU, VRAM, NVIDIA/AMD driver visibility, Ollama version,
  loaded models (`ollama ps`), and environment variables to honestly explain why
  Ollama reports GPU VRAM = 0 (CPU-only inference) without assuming GPU support.
#>

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " MedAtlas Windows Hardware & Ollama GPU Diagnostics (Read-Only)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

Write-Host "`n[1] CPU & System RAM:" -ForegroundColor Yellow
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$cs = Get-CimInstance Win32_ComputerSystem
$os = Get-CimInstance Win32_OperatingSystem
Write-Host ("  CPU           : {0} ({1} cores / {2} logical)" -f $cpu.Name.Trim(), $cpu.NumberOfCores, $cpu.NumberOfLogicalProcessors)
Write-Host ("  Total RAM     : {0:N2} GB (Free: {1:N2} GB)" -f ($cs.TotalPhysicalMemory / 1GB), ($os.FreePhysicalMemory / 1MB))

Write-Host "`n[2] GPU Adapters (WMI Win32_VideoController):" -ForegroundColor Yellow
$gpus = Get-CimInstance Win32_VideoController
foreach ($g in $gpus) {
  $vramGb = if ($g.AdapterRAM -and $g.AdapterRAM -gt 0) { "{0:N2} GB (32-bit WMI cap)" -f ($g.AdapterRAM / 1GB) } else { "Unknown / Shared" }
  Write-Host ("  - {0} | Driver: {1} | Reported RAM: {2}" -f $g.Name, $g.DriverVersion, $vramGb)
}

Write-Host "`n[3] NVIDIA CUDA Check (nvidia-smi):" -ForegroundColor Yellow
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  nvidia-smi --query-gpu=name,memory.total,memory.used,memory.free,driver_version --format=csv
} else {
  Write-Host "  nvidia-smi NOT found (no NVIDIA CUDA driver or non-NVIDIA GPU)." -ForegroundColor DarkYellow
}

Write-Host "`n[4] Ollama Runtime & Active VRAM (ollama ps):" -ForegroundColor Yellow
if (Get-Command ollama -ErrorAction SilentlyContinue) {
  Write-Host ("  Version       : " + (ollama --version))
  Write-Host "  Installed models:"
  ollama list
  Write-Host "`n  Active models & Processor/VRAM split (ollama ps):"
  ollama ps
} else {
  Write-Host "  ollama CLI not found on PATH." -ForegroundColor Red
}

Write-Host "`n[5] Relevant Ollama Environment Variables (Current Process & User):" -ForegroundColor Yellow
$vars = @("OLLAMA_HOST", "OLLAMA_ORIGINS", "OLLAMA_NUM_GPU", "CUDA_VISIBLE_DEVICES", "HIP_VISIBLE_DEVICES", "OLLAMA_VULKAN")
foreach ($v in $vars) {
  $procVal = [Environment]::GetEnvironmentVariable($v, "Process")
  $userVal = [Environment]::GetEnvironmentVariable($v, "User")
  Write-Host ("  {0,-22} Process='{1}' | User='{2}'" -f $v, $procVal, $userVal)
}

Write-Host "`n[6] Honest Diagnosis Notes:" -ForegroundColor Green
Write-Host "  - If 'ollama ps' shows 100% CPU (size_vram = 0), common causes are:"
Write-Host "    1. Integrated GPU (Intel UHD/Iris or unsupported AMD iGPU) — not supported by CUDA/ROCm."
Write-Host "    2. Missing or outdated NVIDIA/AMD GPU driver."
Write-Host "    3. Insufficient free VRAM for model + num_ctx."
Write-Host "    4. OLLAMA_NUM_GPU=0 or CUDA_VISIBLE_DEVICES disabling GPU."
Write-Host "  - On CPU-only machines running qwen3:4b, enable MedAtlas 'Fast Answer (think: false)' mode"
Write-Host "    so hidden chain-of-thought tokens do not consume >180s before the first Chinese word."
