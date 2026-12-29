/**
 * Record a client architecture decision once, in plain words, so it is never asked again and never overridden by ours.
 *
 * Decisions live in `.evyasys/architecture/client/overrides.md` under `## Decided`, one line each:
 *   - D-007 | 2026-12-18 | money | Store money as integer cents. | replaces R-constants-enums
 * The topic is the identity: recording the same topic again changes nothing and returns the existing line. Nothing already in the file is
 * rewritten (append only). RULES.md embeds every decision word for word on its next regeneration; `replaces` removes that rule from RULES.md.
 * A story draft the client declines is a decision too: topic `declined-ARCH-xxxxxx`, so it is never offered again.
 *
 * Config source: none (repository root from config.js).
 *
 * Add `--security` to any command for the security standard (`.evyasys/security/client/overrides.md`).
 *
 * CLI:   node arch-decide.js add --topic money --rule "Store money as integer cents" [--replaces R-naming]
 *        node arch-decide.js change --topic money --rule "Store money as decimal(18,4)"      a new line that replaces the earlier one, which stays
 *        node arch-decide.js decline --story ARCH-1a2b3c --reason "not for us"
 *        node arch-decide.js list
 *        node arch-decide.js find --topic money        (exit 0 and prints the line when decided, exit 4 when not — ask only then)
 *
 * API:   add, change, decline, find, list (see arch-model.appendDecision / listDecisions)
 */
const model = require('./arch-model');

const today = () => new Date().toISOString().slice(0, 10);

function add(repoRoot, { topic, rule, replaces, domain }) { return model.appendDecision(repoRoot, { topic, rule, replaces, today: today(), domain }); }
function change(repoRoot, { topic, rule, domain }) { return model.appendDecision(repoRoot, { topic, rule, change: true, today: today(), domain }); }
function decline(repoRoot, { story, reason, domain }) { return model.appendDecision(repoRoot, { topic: `declined-${story}`, rule: reason || 'declined by the client — do not offer this story again', today: today(), domain }); }
function find(repoRoot, topic, domain) {
  const key = model.topicKey(topic);
  return model.listDecisions(repoRoot, domain).find(d => d.topic === key) || null;
}

function arg(name) { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; }

if (require.main === module) {
  const repoRoot = require('./docs-map').projectRoot([process.cwd()]) || require('./config').resolveRepoRoot();
  const command  = process.argv[2];
  const domain   = process.argv.includes('--security') ? 'security' : 'architecture';
  const out = value => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  try {
    if (command === 'add') out(add(repoRoot, { topic: arg('topic'), rule: arg('rule'), replaces: arg('replaces'), domain }));
    else if (command === 'change') out(change(repoRoot, { topic: arg('topic'), rule: arg('rule'), domain }));
    else if (command === 'decline') out(decline(repoRoot, { story: arg('story'), reason: arg('reason'), domain }));
    else if (command === 'list') out(model.listDecisions(repoRoot, domain));
    else if (command === 'find') { const d = find(repoRoot, arg('topic'), domain); out(d); process.exit(d ? 0 : 4); }
    else { process.stderr.write('Usage: node arch-decide.js add|change|decline|list|find [--security]\n'); process.exit(1); }
  } catch (err) { process.stderr.write(`[evyasys:architecture] ${err.message}\n`); process.exit(1); }
}

module.exports = { add, change, decline, find };
