/**
 * What is left for a person to do on the Git server after /evyasys:Setup, one small step at a time: for the delivery automation
 * (automation-install.js) and for the checks of pull requests (pr-checks-install.js). Read-only.
 *
 * API:  steps(cfg)   → [{ title, text }]     empty when neither is in use
 *       verify(cfg)  → string[] of problems of both
 *
 * CLI:
 *   node server-steps.js [N]        how many steps there are and step N (default 1)
 *   node server-steps.js verify
 *   node server-steps.js required   JSON { inUse, green, open }: may the build check be offered as required? green = it has passed on a pull request;
 *                                   open = shared branches where it is there but not required yet
 */
const automation = require('./automation-install');
const checks     = require('./pr-checks-install');
const gitProtect = require('./git-protect');
const gitOps     = require('./git-ops');

function steps(cfg) {
  const delivery = cfg.git.enabled && cfg.git.automation !== 'off' && !automation.gap(cfg);
  const files    = [...(delivery ? [`${automation.HOME}/`, automation.WORKFLOWS[cfg.git.automation]] : []), ...checks.filesOf(cfg)];
  if (files.length === 0) return [];
  return [
    { title: 'Bring the files in', text: `Save them on a branch and merge them through a pull request, like any other change ("save my work" does it): ${files.join(', ')}. The server uses them once they have arrived in your shared branch.` },
    ...(delivery ? automation.steps(cfg) : []),
    ...checks.steps(cfg),
  ];
}

const verify = cfg => [...automation.verify(cfg), ...checks.verify(cfg)];

function requirable(cfg) {
  if (!checks.filesOf(cfg).includes(checks.FILES[0])) return { inUse: false, green: false, open: [] };
  const remoteUrl = gitOps.remoteUrl(cfg.repoRoot, cfg.git.remote);
  return { inUse: true, ...gitProtect.checkStatus({ repoRoot: cfg.repoRoot, remoteUrl, branches: gitProtect.sharedBranches(cfg), workflow: checks.WORKFLOW, name: checks.CHECK_NAME }) };
}

module.exports = { steps, verify, requirable };

if (require.main === module) {
  const [what = '1'] = process.argv.slice(2);
  require('./config').loadConfig().then((cfg) => {
    const out = text => process.stdout.write(`${text}\n`);
    if (what === 'verify')   { const found = verify(cfg); out(found.length > 0 ? found.join('\n') : 'ok'); return; }
    if (what === 'required') { out(JSON.stringify(requirable(cfg))); return; }
    if (!/^\d+$/.test(what)) { process.stderr.write('Usage: node server-steps.js [N] | verify | required\n'); process.exitCode = 2; return; }
    const all  = steps(cfg);
    const step = all[Number(what) - 1];
    if (all.length === 0) { out('Nothing to do: neither the delivery automation nor a check for pull requests is switched on.'); return; }
    out(step ? `Step ${what} of ${all.length} — ${step.title}\n${step.text}` : `There are ${all.length} steps.`);
  });
}
