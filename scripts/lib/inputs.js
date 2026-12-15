/**
 * Inputs folders — the one place a person drops the documents, wireframes, screenshots, specs and sample data that belong to a piece of work,
 * so a command reads them before it asks questions and nobody has to wonder where things go.
 *
 * Scopes and where each lives (all under `.evyasys/`, committed with the work):
 *   design:<id>        knowledge/design/<id>/inputs/            beside the design contract and mockups
 *   epic:<id>          board/epics/<id>/inputs/                 beside the epic's stories (the epic folder must already exist)
 *   story:<id>         <story folder>/inputs/                   beside the story file (the folder must already exist)
 *   requirement:<slug> knowledge/inputs/<slug>/                 a requirement that has no design, epic or story yet
 *
 * The folder is created with a short README. This library only lists names and sizes — it never reads contents, and no agent writes here.
 * `knowledge-base.js` never indexes an `inputs` folder.
 *
 * CLI (from the repository root):
 *   node inputs.js --scope design:vendor-onboarding     creates the folder when missing and prints { folder, files[], empty } as JSON
 *
 * API: scopeFolder(repoRoot, scope), info(repoRoot, scope, { create }), README_TEXT
 */
const fs   = require('fs');
const path = require('path');
const { findStoryDir } = require('./board-paths');

const INPUTS_DIR = 'inputs';
const MAX_LISTED = 60;
const ID_RE      = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;
const KINDS      = ['design', 'epic', 'story', 'requirement'];

const README_TEXT = [
  '# Inputs for this work',
  '',
  'Drop anything that helps here — the command reads it before it asks you questions, so you answer less.',
  '',
  '| Put here | Examples |',
  '|---|---|',
  '| Requirements | the brief, an e-mail, meeting notes, a ticket export (`.md`, `.txt`, `.pdf`, `.docx`) |',
  '| Wireframes and sketches | photos of a whiteboard, Figma exports, screenshots (`.png`, `.jpg`, `.svg`) |',
  '| Specs and rules | a business-rules sheet, a policy, a regulation excerpt, an API description |',
  '| Sample data | a spreadsheet or CSV with realistic rows, an example report or invoice |',
  '| Links | a `links.txt` with one address per line — nothing is downloaded, the command only records them |',
  '',
  'Sub-folders are fine (`wireframes/`, `specs/`, `data/`). Nothing here is edited or sent anywhere; the files stay yours.',
  '',
].join('\n');

function parseScope(scope) {
  const [kind, ...rest] = String(scope || '').split(':');
  const id = rest.join(':');
  if (!KINDS.includes(kind) || !ID_RE.test(id)) return null;
  return { kind, id };
}

/** The folder for a scope, or null when it cannot be placed (unknown kind, bad id, a story that is not on the board). */
function scopeFolder(repoRoot, scope) {
  const parsed = parseScope(scope);
  if (!parsed) return null;
  const evya = path.join(repoRoot, '.evyasys');
  if (parsed.kind === 'design')      return path.join(evya, 'knowledge', 'design', parsed.id, INPUTS_DIR);
  if (parsed.kind === 'epic') {
    // An epic folder is what the board snapshot counts as an epic: never create one just to hold inputs.
    const epicDir = path.join(evya, 'board', 'epics', parsed.id);
    return fs.existsSync(epicDir) ? path.join(epicDir, INPUTS_DIR) : null;
  }
  if (parsed.kind === 'requirement') return path.join(evya, 'knowledge', INPUTS_DIR, parsed.id);
  const storyDir = findStoryDir(repoRoot, parsed.id);
  return storyDir ? path.join(storyDir, INPUTS_DIR) : null;
}

function listFiles(dir) {
  const files = [];
  const walk = (current, prefix) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (files.length >= MAX_LISTED) return;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(current, entry.name), rel);
      else if (rel !== 'README.md') files.push({ file: rel, bytes: fs.statSync(path.join(current, entry.name)).size });
    }
  };
  walk(dir, '');
  return files;
}

function info(repoRoot, scope, { create = true } = {}) {
  const dir = scopeFolder(repoRoot, scope);
  if (!dir) return { scope, error: 'unknown scope, bad id, or an epic / story that is not on the board — use design:<id>, epic:<id>, story:<id> or requirement:<slug>' };
  if (create) {
    fs.mkdirSync(dir, { recursive: true });
    const readme = path.join(dir, 'README.md');
    if (!fs.existsSync(readme)) fs.writeFileSync(readme, README_TEXT, 'utf8');
  } else if (!fs.existsSync(dir)) {
    return { scope, folder: path.relative(repoRoot, dir).split(path.sep).join('/'), files: [], empty: true, exists: false };
  }
  const files = listFiles(dir);
  return { scope, folder: path.relative(repoRoot, dir).split(path.sep).join('/'), files, empty: files.length === 0, exists: true };
}

if (require.main === module) {
  const at    = process.argv.indexOf('--scope');
  const scope = at > 0 ? process.argv[at + 1] : '';
  const out   = info(require('./config').resolveRepoRoot(), scope);
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  if (out.error) process.exit(2);
}

module.exports = { scopeFolder, info, README_TEXT, INPUTS_DIR };
