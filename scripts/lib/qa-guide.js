/**
 * Guided questions for people who are new to testing or to a design discussion: a short, fixed list per role (QA, Design / Discover), each with a
 * recommended default and a line saying which command or flag the answer feeds — so the questions also teach what the tool does.
 *
 * Answers are kept as project memory (memory.js, type decision, name = the question id), so a question that was answered is never asked again.
 * The list is data (.ai/workflows/qa/guide.json) — the project can extend it with .evyasys/qa/guide.json.
 * Screenshot choices are NOT in this list on purpose: they are asked before each frontend / E2E run and never saved (see qa-run.js).
 *
 * CLI:  node qa-guide.js pending --role qa|design    → the questions still unanswered (JSON, at most 8)
 *       node qa-guide.js answer --id qa-depth --text "Lean"   → saves one answer (also accepts --text defaults to take the recommended one)
 *
 * API: questions(repoRoot, role) · pending(repoRoot, role) · answer(repoRoot, { id, text })
 */
const fs   = require('fs');
const path = require('path');
const memory = require('./memory');

const MAX_QUESTIONS = 8;
const ROLES = ['qa', 'design'];

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };

function questions(repoRoot, role) {
  if (!ROLES.includes(role)) return [];
  const ours   = readJson(path.join(__dirname, '..', '..', '.ai', 'workflows', 'qa', 'guide.json'))[role] || [];
  const theirs = readJson(path.join(repoRoot, '.evyasys', 'qa', 'guide.json'))[role] || [];
  const byId = new Map(ours.map(q => [q.id, q]));
  for (const q of theirs) if (q && q.id && q.ask) byId.set(q.id, q);
  return [...byId.values()];
}

function pending(repoRoot, role) {
  const done = new Set(memory.list(repoRoot, {}).map(e => e.name));
  return questions(repoRoot, role).filter(q => !done.has(q.id)).slice(0, MAX_QUESTIONS);
}

function answer(repoRoot, { id, text }) {
  const q = [...questions(repoRoot, 'qa'), ...questions(repoRoot, 'design')].find(x => x.id === id);
  if (!q) return { error: `no such question: ${id}` };
  const value = !text || /^defaults?$/i.test(String(text).trim()) ? q.default : String(text).trim();
  return memory.add(repoRoot, { name: id, type: 'decision', description: q.ask.slice(0, 120), text: `${value}` });
}

if (require.main === module) {
  const repoRoot = require('./config').resolveRepoRoot();
  const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const command = process.argv[2];
  if (command === 'pending') {
    process.stdout.write(`${JSON.stringify(pending(repoRoot, arg('--role') || 'qa'), null, 2)}\n`);
  } else if (command === 'answer') {
    const result = answer(repoRoot, { id: arg('--id'), text: arg('--text') });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result && (result.error || result.ok === false) ? 2 : 0);
  } else {
    process.stderr.write('Usage: node qa-guide.js pending --role qa|design | answer --id <id> --text <answer|defaults>\n');
    process.exit(1);
  }
}

module.exports = { questions, pending, answer, MAX_QUESTIONS };
