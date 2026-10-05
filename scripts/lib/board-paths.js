/**
 * Where board artefacts live — the single place that knows the `.evyasys/board` hierarchy (CLAUDE.md §9).
 *
 *   .evyasys/board/epics/{epicId}/{epicId}_Epic.md
 *   .evyasys/board/epics/{epicId}/stories/{storyId}/…
 *   .evyasys/board/stories/{storyId}/…          (stories with no epic)
 *
 * Story folders are resolved through the local map first (`adoMap.lookupDir`), then by looking on disk;
 * nothing here invents a folder for a story that does not exist.
 *
 * API:
 *   boardPath(repoRoot, ...parts)   → absolute path under .evyasys/board
 *   findStoryDir(repoRoot, storyId) → existing story folder, or null
 */
const fs   = require('fs');
const path = require('path');
const adoMap = require('./ado-map');

const BOARD_DIR = ['.evyasys', 'board'];

function boardPath(repoRoot, ...parts) {
  return path.join(repoRoot, ...BOARD_DIR, ...parts);
}

function isDirectory(abs) {
  try { return fs.statSync(abs).isDirectory(); } catch { return false; }
}

function findStoryDir(repoRoot, storyId) {
  const mapped = adoMap.lookupDir(repoRoot, storyId);
  if (mapped && isDirectory(mapped)) return mapped;

  const epicsDir = boardPath(repoRoot, 'epics');
  const epicIds  = isDirectory(epicsDir) ? fs.readdirSync(epicsDir) : [];
  const candidates = [
    ...epicIds.map(epicId => path.join(epicsDir, epicId, 'stories', storyId)),
    boardPath(repoRoot, 'stories', storyId),
  ];
  return candidates.find(isDirectory) || null;
}

module.exports = { boardPath, findStoryDir };
