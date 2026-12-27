/**
 * Session-start hook for Evyasys.
 *
 * Loads the layered project context that every /evyasys:* command depends on:
 *   1. Plugin defaults  (.ai/{rules,memory,integrations,workflows})
 *   2. Project overlay  (.evyasys/{project.yaml, rules, memory, workflows, inputs})
 *   3. User credentials (~/.evyasys/credentials)
 *
 * Also says where the project stands. Setup is optional: a project without it hears once per session what it could have, never that it must.
 */
const fs   = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadConfig } = require('../scripts/lib/config');
const gitInstall = require('../scripts/lib/git-install');

const PM_LABELS = {
  local:  'Local folder only',
  devops: 'Azure DevOps',
  jira:   'JIRA',
  github: 'GitHub Projects',
};
const N_LABELS = {
  none:     'Not needed',
  teams:    'Teams',
  slack:    'Slack',
  whatsapp: 'WhatsApp',
  email:    'Email',
};

function readDir(dir, exts = ['.md', '.json', '.yaml', '.yml']) {
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(out, readDir(full, exts));
    else if (exts.includes(path.extname(entry.name))) out[full] = fs.readFileSync(full, 'utf8');
  }
  return out;
}

module.exports = async function (ctx) {
  const cfg = await loadConfig({ ctx });

  // ── Onboarding check ─────────────────────────────────────────────────────────
  // Run before context injection so the user sees guidance even if nothing is set up.
  // Someone who answered "no" to an offer (setup-needs.js) is not reminded of it in every session.
  // Choosing only the Git part is a finished setup too: what else a command could use, it offers itself.
  const isSetUp = cfg.isConfigured || cfg.git.configured;
  if (typeof ctx.send === 'function' && (isSetUp || !cfg.declined.board)) {
    if (!cfg.hasEvyasysDir) {
      // Brand-new project — nothing exists yet.
      ctx.send(
        `Welcome to Evyasys! Nothing has to be set up first — say what you want to do, for example "I have an idea for …" or "plan this requirement".\n\n` +
        `Two things make it better, whenever you like:\n` +
        `  • \`/evyasys:Setup\` connects your team's board, messages and Git.\n` +
        `  • \`/evyasys:Docs\` learns this project, so the work follows its rules.\n\n` +
        `If something is missing when it would help, you are asked once.`
      );
    } else if (!cfg.hasProjectYaml) {
      // .evyasys/ folder exists (e.g. committed by teammate) but user hasn't configured locally.
      ctx.send(
        `Evyasys works in this project folder. No board or team channel is connected yet; that is optional, and \`/evyasys:Setup\` adds them.`
      );
    } else if (!isSetUp) {
      // project.yaml exists but has only default/empty values — Setup was never completed.
      ctx.send(
        `Evyasys works in this project folder. No board or team channel is chosen yet; that is optional, and \`/evyasys:Setup\` adds them.`
      );
    } else {
      // Configured — check for credential gaps and missing docs.
      const pmLabel     = PM_LABELS[cfg.pmTool]     || cfg.pmTool;
      const notifLabel  = N_LABELS[cfg.notificationTool] || cfg.notificationTool;
      const gaps        = [...(cfg.declined.board ? [] : cfg.gaps.board), ...(cfg.declined.messages ? [] : cfg.gaps.messages)];
      const projName    = cfg.project.name || path.basename(cfg.repoRoot);

      if (gaps.length > 0) {
        ctx.send(
          `Evyasys — **${projName}** | PM: ${pmLabel} | Notifications: ${notifLabel}\n\n` +
          `Not set up on this computer yet:\n` +
          gaps.map(g => `  • ${g}`).join('\n') + '\n\n' +
          `Everything works without them; only that part is left out. \`/evyasys:Setup\` adds them (saved encrypted, on this computer).`
        );
      } else if (!cfg.hasDocs && !cfg.declined.docs) {
        ctx.send(
          `Evyasys — **${projName}** | PM: ${pmLabel} | Notifications: ${notifLabel}\n\n` +
          `📚 This project is not described yet. \`/evyasys:Docs\` learns it once, so the work follows its rules; until then they are read from the code each time.`
        );
      } else {
        // Everything is ready — normal status line.
        const mode = cfg.dryRun ? 'dry-run' : 'live';
        ctx.send(
          `Evyasys ready — **${projName}** | PM: ${pmLabel} | Notifications: ${notifLabel} | Mode: ${mode}`
        );
      }
    }
  }

  if (typeof ctx.send === 'function' && cfg.hasEvyasysDir && gitInstall.brokenAsModule(cfg.repoRoot)) {
    ctx.send('The branch protection in this project is from an older version and cannot run here, so saving with Git may fail. Run `/evyasys:Setup` once to replace it.');
  }

  // The Claude Code SessionStart adapter only wants the status line above; the rest is a full read of every rule file and a repo scan.
  if (ctx.statusOnly) return;

  // ── Context loading (runs regardless of config state) ────────────────────────
  // Plugin layer (defaults)
  const pluginRules        = readDir(path.join(cfg.pluginRoot, '.ai', 'rules'));
  const pluginIntegrations = readDir(path.join(cfg.pluginRoot, '.ai', 'integrations'));
  const pluginWorkflows    = readDir(path.join(cfg.pluginRoot, '.ai', 'workflows'));
  const pluginMemoryPath   = path.join(cfg.pluginRoot, '.ai', 'memory', 'evyaflow.json');
  const pluginMemory       = fs.existsSync(pluginMemoryPath) ? fs.readFileSync(pluginMemoryPath, 'utf8') : '{}';

  // Project overlay — safe even when directories don't exist (readDir returns {})
  const projectDir      = path.join(cfg.repoRoot, '.evyasys');
  const projectRules    = readDir(path.join(projectDir, 'rules'));
  const projectWorkflows = readDir(path.join(projectDir, 'workflows'));
  const projectInputs   = readDir(path.join(projectDir, 'inputs'));
  const projectMemory   = readDir(path.join(projectDir, 'memory'));

  // Repo scan summary (best effort)
  let repoScan = '';
  try {
    const py = spawnSync('python', [path.join(cfg.pluginRoot, 'scripts', 'repo_scan.py'), '--summary'], {
      cwd: cfg.repoRoot, timeout: 15000, encoding: 'utf8',
      env: { PATH: process.env.PATH },
    });
    repoScan = py.stdout || py.stderr || '';
  } catch (e) {
    repoScan = `(repo_scan unavailable: ${e.message})`;
  }

  const context = {
    'evyasys.mode':             cfg.dryRun ? 'dry-run' : 'live',
    'evyasys.project':          cfg.project,
    'evyasys.pmTool':           cfg.pmTool,
    'evyasys.notificationTool': cfg.notificationTool,
    'evyasys.isConfigured':     cfg.isConfigured,
    'evyasys.hasDocs':          cfg.hasDocs,
    'evyasys.rules.plugin':     pluginRules,
    'evyasys.rules.project':    projectRules,
    'evyasys.integrations':     pluginIntegrations,
    'evyasys.workflows.plugin': pluginWorkflows,
    'evyasys.workflows.project': projectWorkflows,
    'evyasys.memory.plugin':    pluginMemory,
    'evyasys.memory.project':   projectMemory,
    'evyasys.inputs':           projectInputs,
    'evyasys.repoScan':         repoScan,
  };

  if (typeof ctx.injectContext === 'function') await ctx.injectContext(context);
  else if (ctx.context) Object.assign(ctx.context, context);
};
