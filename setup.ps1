# Evyasys plugin setup (Windows PowerShell).
# Run once on each developer's machine right after cloning this folder.
#   powershell -ExecutionPolicy Bypass -File setup.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

function Say($m)  { Write-Host "[evyasys] $m" -ForegroundColor Cyan }
function Warn($m) { Write-Host "[evyasys] $m" -ForegroundColor Yellow }
function Ok($m)   { Write-Host "[evyasys] $m" -ForegroundColor Green }

Say "Setting up Evyasys plugin in $root"

function HasCmd($name) { $null -ne (Get-Command $name -ErrorAction SilentlyContinue) }
if (-not (HasCmd 'node'))   { Warn 'node not found — JS hooks/integrations will not run.' }
if (-not (HasCmd 'python')) { Warn 'python not found — Python helpers will not run.' }

if (HasCmd 'python') {
    try {
        python -c "import requests" 2>$null
        if ($LASTEXITCODE -eq 0) { Ok "Python 'requests' is available." }
        else { Warn "Python 'requests' missing. Run: python -m pip install requests --user" }
    } catch { Warn 'Could not test requests import.' }
}

$required = @(
    '.claude-plugin/plugin.json',
    'commands/command.json',
    'hooks/evyasys-load-context.js',
    '.ai/manifest.yaml',
    '.ai/memory/evyaflow.json',
    '.ai/workflows/docs/PROMPT.md',
    '.ai/workflows/docs/PROMPT.md',
    '.ai/workflows/plan/PROMPT.md',
    '.ai/workflows/build/PROMPT.md',
    '.ai/workflows/qa/PROMPT.md',
    'scripts/login.ps1',
    'project-template/.evyasys/project.yaml.example'
)
foreach ($f in $required) {
    if (-not (Test-Path $f)) { Warn "Missing $f" }
    else { Ok "OK: $f" }
}

Ok 'Plugin scaffold validated.'
Write-Host ''
Write-Host '  Next steps:' -ForegroundColor White
Write-Host ''
Write-Host '  1) Register the plugin in Claude Code:' -ForegroundColor White
Write-Host "       /plugin marketplace add $root" -ForegroundColor Gray
Write-Host '       /plugin install evyasys@EvyaGovernance' -ForegroundColor Gray
Write-Host '     Then fully quit and reopen Claude Code.' -ForegroundColor Gray
Write-Host ''
Write-Host '  2) For each project, open Claude Code from within that project folder and run:' -ForegroundColor White
Write-Host '       /evyasys:Setup' -ForegroundColor Gray
Write-Host ''
Write-Host '  3) Commands:' -ForegroundColor White
Write-Host '       /evyasys:Docs [--update|--retrain]  — rules, digests, module knowledge, wired into Claude Code' -ForegroundColor Gray
Write-Host '       /evyasys:Plan [doc]                 — epic, stories and expert tasks in one run' -ForegroundColor Gray
Write-Host '       /evyasys:Build <StoryID>            — code, tests, review and real checks, Ready for QA' -ForegroundColor Gray
Write-Host '       /evyasys:Qa [plan|run|signoff|audit] — QA workbook, runs, bug drafts, story sign-off' -ForegroundColor Gray
Write-Host '       /evyasys:Update                     — update plugin to latest version' -ForegroundColor Gray
Write-Host ''
