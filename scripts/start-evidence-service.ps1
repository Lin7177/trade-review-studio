param(
  [string]$ReportDir = '',
  [int]$Port = 43121,
  [int]$BatchRows = 20000,
  [switch]$GenerateSynthetic
)

$ErrorActionPreference = 'Stop'
$StudioDir = Split-Path -Parent $PSScriptRoot
$Python = Join-Path $StudioDir '.venv\Scripts\python.exe'

if (-not (Test-Path -LiteralPath $Python)) {
  throw "Python environment not found: $Python"
}

Set-Location -LiteralPath $StudioDir

if ($GenerateSynthetic) {
  if ($ReportDir) {
    throw 'Use either -GenerateSynthetic or -ReportDir, not both'
  }
  $Generator = Join-Path $StudioDir 'examples\synthetic-report\generate_min01_fixture.py'
  $GeneratedRoot = Join-Path $StudioDir 'examples\synthetic-report\generated'
  & $Python $Generator --output $GeneratedRoot
  if ($LASTEXITCODE -ne 0) { throw 'Synthetic report generation failed' }
  $ReportDir = Join-Path $GeneratedRoot 'report'
}

$ServerArgs = @('-m', 'evidence_service.server', '--port', $Port)
if ($ReportDir) {
  & $Python -m evidence_service.compactor --report-dir $ReportDir --batch-rows $BatchRows
  if ($LASTEXITCODE -ne 0) { throw 'Evidence compaction failed' }
  $ServerArgs += @('--report-dir', $ReportDir)
}
& $Python @ServerArgs
