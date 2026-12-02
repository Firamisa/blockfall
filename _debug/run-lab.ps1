param(
  [int]$WaitMs = 60000,
  [string]$Hash = "",
  [string]$Shot = "",
  [int]$PollMs = 1000,
  [int]$Seed = 0
)
if($Hash -and -not $Hash.StartsWith("#")){ $Hash = "#" + $Hash }
if($Seed -ne 0){
  if($Hash){ $Hash = $Hash + "&seed=$Seed" } else { $Hash = "#seed=$Seed" }
}
$ErrorActionPreference = "Continue"
$node = "C:\Users\Firamisa\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
$root = (Get-Location).Path
if(-not (Get-ChildItem -LiteralPath $root -Filter "AI*.html" -ErrorAction SilentlyContinue)){
  $root = Split-Path -Parent $PSScriptRoot
}
# 注意：本文件按 UTF-8(无 BOM) 保存，PowerShell 5.1 会按 ANSI 读取，中文会乱码。
# 所以这里只用 ASCII 通配符定位实验室页（文件名以 AI 开头的那个 html）。
$cnt = @(Get-ChildItem -LiteralPath $root -Filter "AI*.html").Count
Write-Host ("[run-lab] root=" + $root + " cnt=" + $cnt)
$lab = (Get-ChildItem -LiteralPath $root -Filter "AI*.html" | Select-Object -First 1).FullName
Write-Host ("[run-lab] lab=" + $lab)
$env:DSH_URL = "file:///" + ($lab -replace '\\','/') + $Hash
$env:DSH_INIT_FILE = Join-Path $PSScriptRoot "probe\seed.js"
$env:DSH_PRE_FILE = Join-Path $PSScriptRoot "probe\solo-start.js"
$env:DSH_POLL_FILE = Join-Path $PSScriptRoot "probe\poll-guard.js"
$env:DSH_POST_FILE = Join-Path $PSScriptRoot "probe\status.js"
$env:DSH_WAIT = "$WaitMs"
$env:DSH_POLL_MS = "$PollMs"
if($Shot){ $env:DSH_SHOT = (Join-Path $root $Shot) } else { $env:DSH_SHOT = "" }
& $node (Join-Path $PSScriptRoot "cdp.js") 2>&1
