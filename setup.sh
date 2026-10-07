#!/usr/bin/env bash
# Evyasys plugin setup (Linux / macOS).
# Run once on each developer's machine right after cloning this folder.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

say()  { printf "\033[1;36m[evyasys]\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m[evyasys]\033[0m %s\n" "$*"; }
ok()   { printf "\033[1;32m[evyasys]\033[0m ✓ %s\n" "$*"; }

say "Setting up Evyasys plugin in $ROOT"

# 1. Tooling
command -v node >/dev/null    || warn "node not found — JS hooks/integrations will not run."
command -v python3 >/dev/null || warn "python3 not found — Python helpers will not run."

# 2. Optional: Python 'requests' (only needed for live calls)
if command -v python3 >/dev/null; then
  if python3 -c "import requests" >/dev/null 2>&1; then
    ok "Python 'requests' is available."
  else
    warn "Python 'requests' missing. Run: python3 -m pip install requests --user"
  fi
fi

# 3. Validate critical files
for f in \
  .claude-plugin/plugin.json \
  commands/command.json \
  hooks/evyasys-load-context.js \
  .ai/manifest.yaml \
  .ai/memory/evyaflow.json \
  .ai/workflows/docs/PROMPT.md \
  .ai/workflows/plan/PROMPT.md \
  .ai/workflows/build/PROMPT.md \
  .ai/workflows/qa/PROMPT.md \
  scripts/login.sh \
  project-template/.evyasys/project.yaml.example; do
  if [ ! -f "$f" ]; then
    warn "Missing $f"
  else
    ok "OK: $f"
  fi
done

ok "Plugin scaffold validated."

cat <<EOF

  Next steps:

  1) Register the plugin in Claude Code:
       /plugin marketplace add $ROOT
       /plugin install evyasys@EvyaGovernance
     Then fully quit and reopen Claude Code.

  2) For each project, open Claude Code from within that project folder and run:
       /evyasys:Setup

  3) Commands:
       /evyasys:Docs [--update|--retrain]  — rules, digests, module knowledge, wired into Claude Code
       /evyasys:Plan [doc]                 — epic, stories and expert tasks in one run
       /evyasys:Build <StoryID>            — code, tests, review and real checks, Ready for QA
       /evyasys:Qa [plan|run|signoff|audit] — QA workbook, runs, bug drafts, story sign-off
       /evyasys:Update                     — update plugin to latest version

EOF
