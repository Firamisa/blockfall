param(
  [string]$Hash = "#maxd=3",
  [string]$Seeds = "1,2,3,4,5,6",
  [int]$Pieces = 200,
  [int]$WaitMs = 240000
)
$ErrorActionPreference = "Continue"
$node = "C:\Users\Firamisa\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
$root = (Get-Location).Path
$lab = (Get-ChildItem -LiteralPath $root -Filter "AI*.html" | Select-Object -First 1).FullName
$labUnix = $lab -replace '\\','/'
$env:DSH_INIT_FILE = Join-Path $PSScriptRoot "probe\seed.js"
$env:DSH_PRE_FILE = Join-Path $PSScriptRoot "probe\autostep.js"
$env:DSH_POLL = "(() => (window.__auto && window.__auto.done) ? 'done' : null)()"
$env:DSH_POLL_FILE = ""
$env:DSH_POST_FILE = Join-Path $PSScriptRoot "probe\autostep-out.js"
$env:DSH_SUMMARY = ""
$env:DSH_LOG = ""
$env:DSH_SHOT = ""
$env:DSH_WAIT = "$WaitMs"
$env:DSH_POLL_MS = "200"
foreach($sd in ($Seeds -split ",")){
  $h = $Hash
  if(-not $h.StartsWith("#")){ $h = "#" + $h }
  $env:DSH_URL = "file:///" + $labUnix + $h + "&seed=" + $sd + "&n=" + $Pieces
  $out = & $node (Join-Path $PSScriptRoot "cdp.js") 2>&1
  $post = ($out | Where-Object { $_ -match '"post"' }) -join ""
  if($post -match '"post": "(.+)"'){
    $j = ($matches[1] -replace '\\"','"') | ConvertFrom-Json
    $ff = "-"
    if($j.firstFail){ $ff = "p" + $j.firstFail.p }
    Write-Output ("seed " + $sd + "  pieces=" + $j.pieces + " quads=" + $j.quads + " ord=" + ($j.ordinary -join ",") + " spin=" + $j.spin + " firstFail=" + $ff)
  } else {
    Write-Output ("seed " + $sd + "  <no post>")
  }
}
