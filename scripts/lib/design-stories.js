/**
 * Which stories use a design? Read only: /evyasys:Design writes no story, it only looks here to suggest a next step that fits.
 *
 * /evyasys:Plan writes the stories and names the design in their `Design:` header line; that line is the link.
 *
 * API:
 *   storiesOf(repoRoot, designId) → [{ storyId, title, hasTasks }]   the stories in the project folder that name this design
 */
const fs   = require('fs');
const path = require('path');
const { boardPath } = require('./board-paths');
const { firstHeading } = require('./md-sections');

const DESIGN_LINE = /^Design:[ \t]*(\S+)/m;

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

function foldersIn(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(dir, e.name)); } catch { return []; }
}

function storiesOf(repoRoot, designId) {
  const folders = [...foldersIn(boardPath(repoRoot, 'epics')).flatMap(epic => foldersIn(path.join(epic, 'stories'))), ...foldersIn(boardPath(repoRoot, 'stories'))];
  return folders.flatMap((dir) => {
    const storyId = path.basename(dir);
    const md      = readText(path.join(dir, `${storyId}_UserStory.md`));
    if ((DESIGN_LINE.exec(md) || [])[1] !== designId) return [];
    return [{ storyId, title: firstHeading(md).replace(new RegExp(`^${storyId}\\s*[—–:-]\\s*`), ''), hasTasks: fs.existsSync(path.join(dir, 'subtasks', `${storyId}_Subtasks.md`)) }];
  });
}

module.exports = { storiesOf };
