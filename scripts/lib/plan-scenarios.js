/**
 * Plan → test scenarios: after a plan is saved locally, the QA task's coverage table of every story is recorded in the module's workbook
 * (qa-module-workbook.js). Scenarios are therefore created at planning time, in business language, and Build and Qa only fill in how each is tested.
 *
 * The QA task is the task block that holds a coverage table (a header with ID and Scenario columns), the last one when several do — its heading is not
 * relied on. The module and feature come from its `**Module › Feature:** X › Y` line (underscores in names are kept); without one the story's title is the
 * feature and the module is "General", and a note says so. Idempotent (a scenario's identity is `StoryID·TC-id`) and fail-open: a problem is a note, never a
 * reason to stop the plan. Local files only — no PM tool, no notification.
 *
 * API: recordScenarios({ cfg, blocks, stories }) → { recorded: [{ module, added, changed }], notes[] }
 */
const { fromTaskTable } = require('./qa-scenarios');
const workbook = require('./qa-module-workbook');

const MODULE_LINE = /\*\*Module\s*[›>]\s*Feature:\*\*\s*(.+)$/im;
const TABLE_HEAD  = /^\s*\|\s*ID\s*\|[^\n]*Scenario[^\n]*\|/im;

/** `_Vendor › Add_` or `Vendor › Add` → ['Vendor', 'Add']; null when it is not two names. */
function moduleAndFeature(line) {
  const text = line.replace(/^[\s_*]+|[\s_*]+$/g, '');
  const parts = text.split(/\s*[›>]\s*/).map(p => p.trim()).filter(Boolean);
  return parts.length >= 2 && !/^</.test(parts[0]) ? [parts[0], parts.slice(1).join(' › ')] : null;
}

function qaBlock(md) {
  const blocks = String(md).split(/^(?=##\s+Task\s+\d+)/m).filter(b => TABLE_HEAD.test(b));
  return blocks.length > 0 ? blocks[blocks.length - 1] : null;
}

async function recordScenarios({ cfg, blocks, stories }) {
  const recorded = []; const notes = [];
  for (const story of stories) {
    try {
      const md = (blocks.tasks || {})[story.storyId];
      if (!md) continue;
      const block = qaBlock(md);
      if (!block) { notes.push(`${story.storyId}: no QA scenario table was found in its tasks — no scenarios were recorded`); continue; }
      const line = MODULE_LINE.exec(block);
      const named = line && moduleAndFeature(line[1]);
      if (!named) notes.push(`${story.storyId}: the QA task has no \`**Module › Feature:**\` line — its scenarios went to the "General" module under the story's title`);
      const [module, feature] = named || ['General', story.title || story.storyId];
      const rows = fromTaskTable(block, { storyId: story.storyId, module, feature });
      if (rows.length === 0) continue;
      const result = await workbook.upsert(cfg.repoRoot, module, rows, { prefix: workbook.slugOf(module).slice(0, 3).toUpperCase(), install: false });
      recorded.push({ module, added: result.added.length, changed: result.changed.length });
      if (result.note) notes.push(result.note);
    } catch (err) {
      notes.push(`scenarios for ${story.storyId} were not recorded: ${err.message}`);
    }
  }
  return { recorded, notes };
}

module.exports = { recordScenarios, moduleAndFeature };
