/**
 * Everything /evyasys:Plan shows the user — pure string building, so the hook only orchestrates and
 * every message can be unit-tested. Nothing here reads files, calls a service or logs.
 *
 * API:
 *   renderIssues(issues, icon)                  → indented list of lint issues
 *   renderLintFailure(lint)                     → message when the quality gate fails
 *   renderPublishPrompt({ preview, lint, ... }) → the final confirmation text
 *   notificationPayloads({ plan, items, ids, pmLabel }) → what to announce (empty lists = send nothing)
 *   renderSummary({ plan, items, ids, pmLabel })        → result ending with the PM IDs
 */

const WRITTEN = new Set(['created', 'updated']);
const FAILED  = new Set(['failed', 'skipped']);

function renderIssues(issues, icon) {
  return issues.map(i => `  ${icon} [${i.where}] ${i.message}`).join('\n');
}

function renderLintFailure(lint) {
  return `Plan quality gate failed — ${lint.errors.length} error(s). Nothing was saved or synced.\n` +
    `${renderIssues(lint.errors, '✖')}\n` +
    (lint.warnings.length > 0 ? `${renderIssues(lint.warnings, '⚠')}\n` : '') +
    'Ask the agent to fix these and re-emit the plan.';
}

function countsLine(label, counts) {
  return `  ${label.padEnd(8)} ${counts.create} new · ${counts.update} update · ${counts.unchanged} unchanged`;
}

function renderPublishPrompt({ preview, lint, pmLabel, hasNotify, notifyLabel }) {
  return `Publish this plan to ${pmLabel}?\n\n` +
    `${countsLine('Epics', preview.epics)}\n${countsLine('Stories', preview.stories)}\n${countsLine('Tasks', preview.tasks)}\n` +
    `  Estimate ${lint.stats.hours}h across ${lint.stats.tasks} tasks · ${lint.stats.acs} acceptance criteria, all covered\n\n` +
    'Order: Epic → Stories → Tasks → dependency links. Unchanged items make no request; existing epics are only tagged.\n' +
    'Before writing, the board is read once more to confirm no ID has been taken since planning started.\n' +
    (hasNotify ? `Notifications via ${notifyLabel}: only for what this run creates or changes.\n` : '');
}

function notificationPayloads({ plan, items, ids, pmLabel }) {
  const touched = new Set(items.filter(i => WRITTEN.has(i.action)).map(i => i.id));
  const failed  = new Set(items.filter(i => FAILED.has(i.action)).map(i => i.id));
  const tasksOf = (storyId) => plan.tasks.filter(t => t.storyId === storyId);

  const epics = plan.epics
    .filter(e => e.status === 'new' && items.some(i => i.id === e.epicId && i.action === 'created'))
    .map(e => ({ epicId: e.epicId, title: e.title, status: 'New', pmId: ids[e.epicId] || null, pmLabel }));

  const stories = plan.stories
    .filter(s => touched.has(s.storyId) || tasksOf(s.storyId).some(t => touched.has(t.taskId)))
    .map(s => {
      const taskIds = tasksOf(s.storyId).map(t => ids[t.taskId]).filter(Boolean);
      const hasFail = failed.has(s.storyId) || tasksOf(s.storyId).some(t => failed.has(t.taskId));
      return { storyId: s.storyId, title: s.title, epicId: s.epicId, points: s.points, pmId: ids[s.storyId] || null, taskCount: taskIds.length, pmIds: taskIds, specCount: 0, status: hasFail ? 'sync-failed' : 'synced' };
    });

  return { epics, stories, storiesOnly: plan.tasks.length === 0 };
}

function renderSummary({ plan, items, ids, pmLabel }) {
  const count    = (action) => items.filter(i => i.action === action).length;
  const failures = items.filter(i => FAILED.has(i.action));
  const tree = plan.stories.map(s => {
    const tasks   = plan.tasks.filter(t => t.storyId === s.storyId);
    const taskIds = tasks.map(t => ids[t.taskId]).filter(Boolean);
    const epic    = s.epicId ? `epic ${s.epicId} → #${ids[s.epicId] || '—'}` : 'no epic yet';
    const detail  = tasks.length > 0 ? `${taskIds.length}/${tasks.length} tasks: ${taskIds.map(id => `#${id}`).join(' ') || '—'}` : 'tasks come with /evyasys:Plan';
    return `  ${s.storyId} → #${ids[s.storyId] || '—'} (${epic}; ${detail})`;
  }).join('\n');

  return `${failures.length === 0 ? '✅' : '⚠️'} ${plan.tasks.length > 0 ? 'Plan' : 'Story'} published to ${pmLabel} — ${count('created')} created, ${count('updated')} updated, ${count('unchanged')} unchanged.\n${tree}` +
    (failures.length > 0
      ? `\n${failures.map(f => `  ✖ ${f.kind} ${f.id}: ${f.error}`).join('\n')}\nRe-run /evyasys:Plan to retry the failed items — nothing already created will be duplicated.`
      : '');
}

module.exports = { renderIssues, renderLintFailure, renderPublishPrompt, notificationPayloads, renderSummary };
