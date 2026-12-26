/**
 * Release documents — the `release` mode of /evyasys:Qa (formerly GenerateReleaseNote).
 *
 * The agent compiles the per-story release notes written at Qa sign-off into one release (grouped by epic, quality gates
 * consolidated, version proposed from the history) and ends its output with one `<!-- EVYARELEASE { json } -->` block.
 * This module turns that into files: Markdown and a branded PDF under `release_notes.output_dir` (default
 * `.evyasys/releases`), an entry in `.evyasys/memory/release-notes.json`, and the `release-generated` notification.
 *
 * API:
 *   parseRelease(output)               → { releaseData, cleaned } (releaseData null when the block is absent or invalid)
 *   describe(cfg, releaseData)         → { releaseName, date, mdPath, pdfPath, storyCount, epicCount, storyPoints }
 *   publish({ cfg, releaseData, markdown, info, log }) → { pdfError, historyFile, notifyError }
 */
const fs   = require('fs');
const path = require('path');
const { runIntegration } = require('./dryrun');
const notify = require('./notify-adapter');
const pdfGen = require('./pdf-generator');

const RELEASE_BLOCK_RE = /<!--\s*EVYARELEASE\s*([\s\S]*?)-->/i;
const DEFAULT_OUTPUT   = '.evyasys/releases';
const HISTORY_FILE     = ['.evyasys', 'memory', 'release-notes.json'];
const MAX_HISTORY      = 50;

function parseRelease(output) {
  const text = String(output || '');
  const match = text.match(RELEASE_BLOCK_RE);
  if (!match) return { releaseData: null, cleaned: text };
  try {
    return { releaseData: JSON.parse(match[1].trim()), cleaned: text.replace(RELEASE_BLOCK_RE, '').trim() };
  } catch {
    return { releaseData: null, cleaned: text };
  }
}

function storyPointsOf(releaseData) {
  return (releaseData.epicGroups || []).flatMap(e => e.stories || []).reduce((sum, s) => sum + (Number(s.storyPoints) || 0), 0);
}

function describe(cfg, releaseData) {
  const releaseName = releaseData.releaseName || 'Release';
  const outputDir   = path.resolve(cfg.repoRoot, (cfg.releaseNotes && cfg.releaseNotes.outputDir) || DEFAULT_OUTPUT);
  const date        = releaseData.releaseDate || new Date().toISOString().split('T')[0];
  const base        = `${releaseName.replace(/[^a-zA-Z0-9._\- ]/g, '_').replace(/\s+/g, '_')}_${date}`;
  return {
    releaseName, date, outputDir, mdPath: path.join(outputDir, `${base}.md`), pdfPath: path.join(outputDir, `${base}.pdf`),
    storyCount: (releaseData.storyIds || []).length, epicCount: (releaseData.epicGroups || []).length, storyPoints: storyPointsOf(releaseData),
  };
}

function readHistory(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { releases: [] }; }
}

function recordHistory(cfg, releaseData, info) {
  const file = path.join(cfg.repoRoot, ...HISTORY_FILE);
  const history = readHistory(file);
  history.releases = [...(history.releases || []), {
    releaseName: releaseData.releaseName, version: releaseData.version || '', releaseDate: info.date, storyIds: releaseData.storyIds || [],
    storyCount: info.storyCount, totalSP: info.storyPoints, mdFile: info.mdPath, pdfFile: info.pdfPath,
  }].slice(-MAX_HISTORY);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(history, null, 2), 'utf8');
  return file;
}

async function publish({ cfg, releaseData, markdown, info, log }) {
  const out = { pdfError: null, historyFile: null, notifyError: null };

  fs.mkdirSync(info.outputDir, { recursive: true });
  fs.writeFileSync(info.mdPath, markdown, 'utf8');

  if (!cfg.dryRun) {
    try { await pdfGen.generate(cfg, releaseData, log); } catch (err) { out.pdfError = err.message; }
  }
  out.historyFile = recordHistory(cfg, releaseData, info);

  if (cfg.notificationTool !== 'none') {
    try { await notify.ensureCredentials(cfg); } catch (err) { return { ...out, notifyError: err.message }; }
    const res = await runIntegration({
      name: `${cfg.notificationTool}:release-generated`, cfg, args: { storyId: info.releaseName, storyCount: info.storyCount, version: releaseData.version, pdfFile: info.pdfPath },
      live: () => notify.send(cfg, {
        event: 'release-generated', storyId: info.releaseName, storyCount: info.storyCount, version: releaseData.version || '', pdfFile: info.pdfPath,
        executiveSummary: releaseData.executiveSummary || '', epicGroups: releaseData.epicGroups || [], qualityGates: releaseData.qualityGates || {},
        knownIssues: releaseData.knownIssues || [],
      }),
    });
    out.notifyError = res.error || null;
  }
  return out;
}

module.exports = { parseRelease, describe, publish };
