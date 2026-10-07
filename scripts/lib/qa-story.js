/**
 * Story mode of /evyasys:Qa — what the former StartQa and FinishQa did, now driven by the same run.
 *
 * Per-story metadata comes from the agent as `<!-- EVYAQASTORY: ID { json } -->`:
 *   { "phase": "start" | "finish", "caseIds": ["VEN-001"], "acs": [{ "id", "passed", "waived", "followUp" }],
 *     "gates": { "security", "performance", "accessibility", "dataIntegrity" }, "docsToUpdate": [], "outcomes": [{ id, status }] }
 *
 *   start   → save <ID>_TestPlan.md, move the story to "In QA", notify qa-started
 *   finish  → decide Done / In QA in code (qa-signoff) from the recorded case results, the grouped defects, the
 *             acceptance criteria, the domain gates and the test-data ledger; save <ID>_ReleaseNotes.md;
 *             Done only when nothing blocks, then notify
 *
 * The PM tool is only ever addressed by its numeric ID from the local map; an Evyasys ID is never passed on.
 *
 * API:
 *   decideStories({ stories, prepared })                          → [{ story, phase, decision? }]
 *   finaliseStories({ cfg, entries, collected, prepared, labels }) → [{ storyId, state, notes[], errors[] }]
 */
const fs   = require('fs');
const path = require('path');
const { runIntegration } = require('./dryrun');
const adoMap   = require('./ado-map');
const boardPaths = require('./board-paths');
const pm       = require('./pm-adapter');
const notify   = require('./notify-adapter');
const pw       = require('./playwright-manager');
const { decideSignoff } = require('./qa-signoff');

const STATUS_BY_RESULT = { Pass: 'PASSED', Fail: 'FAILED', Blocked: 'BLOCKED', Skipped: 'SKIPPED' };
const QA_STATE   = 'In QA';
const DONE_STATE = 'Done';

function caseRows(prepared) {
  return new Map(Object.values(prepared.state.casesByModule).flat().map(c => [c.id, c]));
}

// The agent's claim that an AC passed is only believed when every case it cites actually passed.
function verifiedAc(ac, rows) {
  if (!Array.isArray(ac.caseIds)) return ac;
  return { ...ac, passed: ac.passed === true && ac.caseIds.length > 0 && ac.caseIds.every(id => (rows.get(id) || {}).result === 'Pass') };
}

// Only outcomes backed by a recorded Pass are passed on to the story spec; ids are restricted so they are safe in a pattern.
function verifiedOutcomes(outcomes, rows) {
  return (Array.isArray(outcomes) ? outcomes : []).filter(o => o && /^[A-Za-z0-9-]{1,24}$/.test(String(o.id)) && o.status === 'PASSED' && (rows.get(o.id) || {}).result === 'Pass');
}

function decideStories({ stories, prepared }) {
  const rows = caseRows(prepared);
  return stories.map(story => {
    const phase = story.phase === 'start' ? 'start' : 'finish';
    if (phase === 'start') return { story, phase };
    const ids      = Array.isArray(story.caseIds) ? story.caseIds : [];
    const outcomes = ids.map(id => ({ id, status: STATUS_BY_RESULT[(rows.get(id) || {}).result] || 'NOT RUN' }));
    const mine     = prepared.clusters.filter(c => c.caseIds.some(id => ids.includes(id)));
    const decision = decideSignoff({
      outcomes, defects: mine.map(c => ({ severity: c.severity, title: c.title })), acs: (story.acs || []).map(ac => verifiedAc(ac, rows)), gates: story.gates || {},
      pendingTestData: prepared.ledgerPending.length,
    });
    return { story, phase, decision };
  });
}

function storyDir(repoRoot, storyId) {
  return adoMap.lookupDir(repoRoot, storyId) || boardPaths.findStoryDir(repoRoot, storyId) || path.join(repoRoot, '.evyasys', 'board', 'stories', storyId);
}

function saveArtefact(repoRoot, storyId, name, body, entry) {
  try {
    const dir = storyDir(repoRoot, storyId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${storyId}_${name}.md`), body, 'utf8');
    entry.notes.push(`${name} saved`);
  } catch (err) {
    entry.errors.push(`${name} could not be saved: ${err.message}`);
  }
}

async function moveState({ cfg, map, storyId, state, labels, entry }) {
  if (cfg.pmTool === 'local') return;
  const pmId = map.lookup(storyId);
  if (!pmId) { entry.errors.push(`${storyId} is not in .ado-map.json — ${labels.pmLabel} state not changed (run /evyasys:Plan first)`); return; }
  const res = await runIntegration({
    name: `${cfg.pmTool}:set-state(${state}) [#${pmId}]`, cfg, args: { storyId: pmId, state },
    live: () => pm.setState(cfg, { storyId: pmId, state }),
  });
  if (res.error) entry.errors.push(`${labels.pmLabel}: ${res.error}`); else entry.pmId = pmId;
}

async function sendEvent({ cfg, event, storyId, extras = {}, entry }) {
  const res = await runIntegration({
    name: `${cfg.notificationTool}:${event} [${storyId}]`, cfg, args: { storyId, ...extras },
    live: () => notify.send(cfg, { event, storyId, ...extras }),
  });
  if (res.error) entry.errors.push(`notification ${event}: ${res.error}`);
}

async function finaliseStories({ cfg, entries, collected, prepared, labels }) {
  const map = adoMap.snapshot(cfg.repoRoot);
  const out = [];
  for (const { story, phase, decision } of entries) {
    const { storyId } = story;
    const entry = { storyId, state: null, notes: [], errors: [], blockers: decision ? decision.blockers : [], warnings: decision ? decision.warnings : [] };
    try {
      if (phase === 'start') {
        if (Object.hasOwn(collected.testPlans, storyId)) saveArtefact(cfg.repoRoot, storyId, 'TestPlan', collected.testPlans[storyId], entry);
        await moveState({ cfg, map, storyId, state: QA_STATE, labels, entry });
        if (labels.hasNotify) await sendEvent({ cfg, event: 'qa-started', storyId, entry });
        entry.state = QA_STATE;
      } else {
        if (Object.hasOwn(collected.releaseNotes, storyId)) saveArtefact(cfg.repoRoot, storyId, 'ReleaseNotes', collected.releaseNotes[storyId], entry);
        const verified = verifiedOutcomes(story.outcomes, caseRows(prepared));
        if (verified.length > 0) pw.updateOutcomes(cfg.repoRoot, storyId, verified);
        const done = decision.state === DONE_STATE;
        if (done) await moveState({ cfg, map, storyId, state: DONE_STATE, labels, entry });
        const mine = prepared.clusters.filter(c => c.caseIds.some(id => (story.caseIds || []).includes(id)));
        if (labels.hasNotify) {
          if (mine.length > 0) await sendEvent({ cfg, event: 'bug-found', storyId, extras: { count: mine.length, criticalCount: mine.filter(c => c.severity <= 2).length || undefined }, entry });
          if (done) await sendEvent({ cfg, event: 'qa-finished', storyId, entry });
        }
        entry.state = decision.state;
      }
    } catch (err) {
      entry.errors.push(err.message);
    }
    out.push(entry);
  }
  return out;
}

module.exports = { decideStories, finaliseStories };
