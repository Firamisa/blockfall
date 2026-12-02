param(
  [string]$Cases = "#la=0;#la=0.5",
  [string]$Seeds = "1",
  [int]$Pieces = 200,
  [int]$WaitMs = 180000,
  [string]$Mode = "step"
)
$ErrorActionPreference = "Continue"
$node = "C:\Users\Firamisa\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
$root = (Get-Location).Path
$lab = (Get-ChildItem -LiteralPath $root -Filter "AI*.html" | Select-Object -First 1).FullName
$labUnix = $lab -replace '\\','/'
$env:DSH_INIT_FILE = Join-Path $PSScriptRoot "probe\seed.js"
if($Mode -eq "step"){
  $env:DSH_PRE_FILE = Join-Path $PSScriptRoot "probe\autostep.js"
  $env:DSH_POLL = "(() => (window.__auto && window.__auto.done) ? 'done' : null)()"
  $env:DSH_POST_FILE = Join-Path $PSScriptRoot "probe\autostep-out.js"
}else{
  $env:DSH_PRE_FILE = Join-Path $PSScriptRoot "probe\solo-start.js"
  $env:DSH_POLL_FILE = Join-Path $PSScriptRoot "probe\poll-guard.js"
  $env:DSH_POST_FILE = Join-Path $PSScriptRoot "probe\status.js"
}
$env:DSH_WAIT = "$WaitMs"
$env:DSH_POLL_MS = "200"
$env:DSH_SUMMARY = "1"
$env:DSH_SHOT = ""
foreach($h in ($Cases -split ";")){
  foreach($sd in ($Seeds -split ",")){
    $hash = $h
    if(-not $hash.StartsWith("#")){ $hash = "#" + $hash }
    $hash = $hash + "&seed=" + $sd + "&n=" + $Pieces
    $env:DSH_URL = "file:///" + $labUnix + $hash
    $env:DSH_TAG = ($h + " seed=" + $sd)
    & $node (Join-Path $PSScriptRoot "cdp.js") 2>&1 | Where-Object { $_ -notmatch '^\[chrome\]' }
  }
}
