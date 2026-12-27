/**
 * Microsoft Teams integration — Adaptive Cards (v1.2) posted to a Power Automate HTTP-trigger webhook.
 * The flow passes the whole body to "Post adaptive card in a chat or channel".
 *
 * ── ONE LAYOUT FOR EVERY CARD ────────────────────────────────────────────────
 *
 *  ┌──────────────────────────────────────────────┐
 *  │ 🔀  STAGE LABEL                              │  coloured header band (tone = status)
 *  │     Title — the one thing that happened      │
 *  │     Subtitle — the story / scope in words    │
 *  └──────────────────────────────────────────────┘
 *   Key        Value                                   ← 3–6 facts, nothing else competes with them
 *   ┌ Section label ───────────────────────────────┐
 *   │ ID     Title                        Board    │   ← real columns, linked board IDs, max 10 rows
 *   └──────────────────────────────────────────────┘
 *   ➡️ Next: the command to run now
 *   [ Open in Azure DevOps ]                            ← buttons (only when the board is known)
 *
 * Tone: blue = planning · amber = in flight / needs a look · green = done / good · red = blocked / action required.
 * The band uses Teams' own container styles, so contrast is correct in light, dark and high-contrast themes.
 *
 * Board links: Azure DevOps, Jira and GitHub IDs become clickable when the project's settings are known.
 *
 * CLI:
 *   node teams_webhook.js <event> [--id <storyId>] [--file <path>] [--count <N>]
 */
const fs = require('fs');
const { loadConfig }        = require('../lib/config');
const { postJsonWithRetry } = require('../lib/http-retry');

const MAX_ROWS      = 10;
const MAX_CELL      = 90;
const MAX_NEWS      = 8;
const PREVIEW_CHARS = 500;
const TONES         = { planning: 'accent', progress: 'warning', good: 'good', blocked: 'attention' };

const clip   = (text, max = MAX_CELL) => (String(text || '').length > max ? `${String(text).slice(0, max - 1)}…` : String(text || ''));
const plural = (n, word) => `${n} ${n === 1 ? word : (/[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`)}`;
const label  = (v) => (v === undefined || v === null || v === '' ? '—' : String(v));

// ── Board links ───────────────────────────────────────────────────────────────

function workItemUrl(cfg, pmId) {
  if (!pmId) return null;
  if (cfg.pmTool === 'devops' && cfg.azure.org && cfg.azure.project) {
    return `https://dev.azure.com/${encodeURIComponent(cfg.azure.org)}/${encodeURIComponent(cfg.azure.project)}/_workitems/edit/${encodeURIComponent(pmId)}`;
  }
  // An older ID map may hold Jira's internal number, which is no address anybody can open.
  if (cfg.pmTool === 'jira' && /^\d+$/.test(String(pmId))) return null;
  if (cfg.pmTool === 'jira' && cfg.jira.domain) return `https://${cfg.jira.domain}/browse/${encodeURIComponent(pmId)}`;
  if (cfg.pmTool === 'github' && cfg.github.owner && cfg.github.repo) return `https://github.com/${cfg.github.owner}/${cfg.github.repo}/issues/${encodeURIComponent(pmId)}`;
  return null;
}

const boardName = (cfg) => ({ devops: 'Azure DevOps', jira: 'Jira', github: 'GitHub' }[cfg.pmTool] || 'the board');

/** `#123` as a link when the board is known, plain text otherwise. */
function idLink(cfg, pmId) {
  if (!pmId) return '—';
  const url = workItemUrl(cfg, pmId);
  const text = cfg.pmTool === 'jira' ? String(pmId) : `#${pmId}`;
  return url ? `[${text}](${url})` : text;
}

function openAction(cfg, pmId, title) {
  const url = workItemUrl(cfg, pmId);
  return url ? { type: 'Action.OpenUrl', title: title || `Open in ${boardName(cfg)}`, url } : null;
}

// ── Building blocks ───────────────────────────────────────────────────────────

function header({ tone, icon, stage, title, subtitle }) {
  return {
    type: 'Container', style: TONES[tone], bleed: true,
    items: [{
      type: 'ColumnSet',
      columns: [
        { type: 'Column', width: 'auto', verticalContentAlignment: 'Center', items: [{ type: 'TextBlock', text: icon, size: 'ExtraLarge' }] },
        {
          type: 'Column', width: 'stretch', items: [
            { type: 'TextBlock', text: stage.toUpperCase(), size: 'Small', weight: 'Bolder', isSubtle: true, spacing: 'None' },
            { type: 'TextBlock', text: title, size: 'Large', weight: 'Bolder', wrap: true, spacing: 'None' },
            subtitle ? { type: 'TextBlock', text: subtitle, size: 'Small', isSubtle: true, wrap: true, spacing: 'None' } : null,
          ].filter(Boolean),
        },
      ],
    }],
  };
}

function facts(pairs) {
  const list = pairs.filter(Boolean);
  return list.length === 0 ? null : { type: 'FactSet', separator: true, spacing: 'Medium', facts: list.map(([title, value]) => ({ title, value: label(value) })) };
}

/** A table of real columns. `columns`: [{ title, width }]; `rows`: arrays of cell strings. */
function table(sectionLabel, columns, rows) {
  if (rows.length === 0) return null;
  const shown = rows.slice(0, MAX_ROWS);
  const line = (cells, head) => ({
    type: 'ColumnSet', spacing: 'Small', separator: !head,
    columns: columns.map((c, i) => ({
      type: 'Column', width: c.width,
      items: [{ type: 'TextBlock', text: head ? c.title : clip(cells[i]), wrap: true, size: 'Small', weight: head ? 'Bolder' : 'Default', isSubtle: head }],
    })),
  });
  return {
    type: 'Container', style: 'emphasis', spacing: 'Medium',
    items: [
      { type: 'TextBlock', text: sectionLabel, weight: 'Bolder', size: 'Small', spacing: 'None' },
      line([], true),
      ...shown.map(cells => line(cells, false)),
      rows.length > shown.length ? { type: 'TextBlock', text: `…and ${rows.length - shown.length} more`, size: 'Small', isSubtle: true, spacing: 'Small' } : null,
    ].filter(Boolean),
  };
}

function next(text) {
  return text ? { type: 'TextBlock', text: `➡️ **Next:** ${text}`, wrap: true, size: 'Small', spacing: 'Medium' } : null;
}

function note(text, color) {
  return text ? { type: 'TextBlock', text, wrap: true, size: 'Small', spacing: 'Medium', ...(color ? { color } : { isSubtle: true }) } : null;
}

function card(blocks, actions = []) {
  const buttons = actions.filter(Boolean);
  return {
    type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.2',
    msteams: { width: 'Full' },
    body: blocks.filter(Boolean),
    ...(buttons.length > 0 ? { actions: buttons } : {}),
  };
}

// ── Core POST ─────────────────────────────────────────────────────────────────

async function post(adaptiveCard) {
  const cfg = await loadConfig();
  if (cfg.dryRun) {
    console.log(`[evyasys:dry-run] Teams Adaptive Card:\n${JSON.stringify(adaptiveCard, null, 2)}`);
    return { dryRun: true };
  }
  if (!cfg.teams || !cfg.teams.webhook) {
    throw new Error('No Teams webhook configured. Run /evyasys:Setup to add the Teams workflow URL.');
  }
  try {
    const r = await postJsonWithRetry(cfg.teams.webhook, adaptiveCard);
    return { ok: true, attempt: r.attempt };
  } catch (err) {
    throw new Error(`Teams POST failed: ${err.message}`);
  }
}

const gateIcon = (value) => { const v = String(value || '').toUpperCase(); return v === 'PASS' ? '✅' : v === 'FAIL' ? '❌' : '➖'; };

// ── Planning ──────────────────────────────────────────────────────────────────

async function storyCreated({ storyId, file }) {
  const preview = file ? clip(fs.readFileSync(file, 'utf8'), PREVIEW_CHARS) : null;
  return post(card([
    header({ tone: 'planning', icon: '📋', stage: 'Planning', title: 'New story ready', subtitle: storyId }),
    facts([['Story', storyId], ['Status', 'Saved — ready for tasks']]),
    preview ? { type: 'Container', style: 'emphasis', spacing: 'Medium', items: [{ type: 'TextBlock', text: preview, wrap: true, size: 'Small' }] } : null,
  ]));
}

async function epicsCreated({ epics }) {
  const cfg = await loadConfig();
  const fresh = epics.filter(e => e.status === 'New').length;
  return post(card([
    header({ tone: 'planning', icon: '📂', stage: 'Planning', title: `${plural(epics.length, 'epic')} ready`, subtitle: [fresh > 0 ? `${fresh} new` : null, epics.length - fresh > 0 ? `${epics.length - fresh} existing` : null].filter(Boolean).join(' · ') }),
    table('Epics', [{ title: 'Epic', width: 'auto' }, { title: 'Title', width: 'stretch' }, { title: 'Status', width: 'auto' }, { title: boardName(cfg), width: 'auto' }],
      epics.map(e => [e.epicId || '—', e.title || '—', e.status === 'New' ? 'New' : 'Existing', e.pmId ? idLink(cfg, e.pmId) : 'not synced'])),
  ]));
}

async function storiesBatchCreated({ stories, projectName }) {
  const cfg = await loadConfig();
  const failed = stories.filter(s => s.status === 'sync-failed' || s.status === 'skipped').length;
  const synced = stories.filter(s => s.status === 'synced').length;
  const tone = failed > 0 ? 'blocked' : (synced === stories.length ? 'good' : 'planning');
  return post(card([
    header({ tone, icon: '📋', stage: failed > 0 ? 'Action required' : 'Planning', title: `${plural(stories.length, 'story')} created`, subtitle: projectName }),
    facts([['Synced to board', synced], failed > 0 ? ['Needs attention', failed] : null]),
    table('Stories', [{ title: 'Story', width: 'auto' }, { title: 'Title', width: 'stretch' }, { title: 'Epic', width: 'auto' }, { title: 'Pts', width: 'auto' }, { title: boardName(cfg), width: 'auto' }],
      stories.map(s => [s.storyId, s.title || '—', s.epicId || '—', s.points || '—', s.pmId ? idLink(cfg, s.pmId) : ({ saved: 'local', 'sync-failed': 'failed', skipped: 'skipped' }[s.status] || '—')])),
  ]));
}

async function subtasksCreated({ storyId, count }) {
  return post(card([
    header({ tone: 'planning', icon: '🗂️', stage: 'Planning', title: 'Tasks ready', subtitle: storyId }),
    facts([['Story', storyId], ['Tasks', count ? plural(count, 'task') : '—'], ['Status', 'Ready for development']]),
    next(`/evyasys:Build ${storyId}`),
  ]));
}

async function subtasksBatchCreated({ stories, sharedTasks, crossStoryFlags, projectName }) {
  const cfg = await loadConfig();
  const tasks = stories.reduce((n, s) => n + (s.taskCount || 0), 0);
  const failed = stories.filter(s => s.status === 'sync-failed' || s.status === 'skipped').length;
  const first = stories.find(s => s.status === 'synced') || stories[0];
  return post(card([
    header({ tone: failed > 0 ? 'blocked' : 'planning', icon: '📝', stage: failed > 0 ? 'Action required' : 'Planning', title: `Plan published — ${plural(stories.length, 'story')}, ${plural(tasks, 'task')}`, subtitle: projectName }),
    facts([['Stories', stories.length], ['Tasks', tasks], failed > 0 ? ['Needs attention', `${plural(failed, 'story')} — re-run /evyasys:Plan`] : null,
      (sharedTasks || []).length > 0 ? ['Shared tasks', (sharedTasks || []).length] : null]),
    table('Stories', [{ title: 'Story', width: 'auto' }, { title: 'Title', width: 'stretch' }, { title: 'Tasks', width: 'auto' }, { title: boardName(cfg), width: 'auto' }],
      stories.map(s => [s.storyId, s.title || '—', s.taskCount || 0, s.pmId ? idLink(cfg, s.pmId) : (s.status === 'synced' ? 'synced' : 'failed')])),
    (crossStoryFlags || []).length > 0 ? note(`⚠️ ${crossStoryFlags.join(' · ')}`) : null,
    first && failed === 0 ? next(`/evyasys:Build ${first.storyId}`) : null,
  ], [openAction(cfg, first && first.pmId)]));
}

async function designFinal({ title, module, stories, files, branch, prUrl, prNumber, next: command }) {
  const cfg  = await loadConfig();
  const list = stories || [];
  return post(card([
    header({ tone: 'good', icon: '🎨', stage: 'Design', title: 'The design is final', subtitle: title }),
    facts([module ? ['Module', module] : null, branch ? ['Saved on', branch] : null]),
    mergedStories(cfg, list),
    (files || []).length > 0 ? note(`📄 ${files.join(' · ')}`) : null,
    next(command),
  ], [openPullRequest(prUrl, prNumber), list.length > 0 ? openAction(cfg, list[0].pmId) : null]));
}

// ── Development ───────────────────────────────────────────────────────────────

async function devKickoff({ storyId, title, pmId, state, branch, prUrl, prNumber }) {
  const cfg = await loadConfig();
  return post(card([
    header({ tone: 'progress', icon: '🚀', stage: 'In progress', title: 'Development started', subtitle: [storyId, title].filter(Boolean).join(' — ') }),
    facts([['Story', storyId], ['Status', state || 'In Progress'], branch ? ['Branch', branch] : null, prNumber ? ['Pull request', `#${prNumber} (draft)`] : null, pmId ? ['Board', idLink(cfg, pmId)] : null]),
  ], [openPullRequest(prUrl, prNumber), openAction(cfg, pmId)]));
}

async function reviewPassed({ storyId }) {
  return post(card([
    header({ tone: 'good', icon: '✅', stage: 'Review', title: 'Code review passed', subtitle: storyId }),
    facts([['Story', storyId], ['Result', 'GO — no critical issues']]),
    next(`/evyasys:Qa signoff ${storyId}`),
  ]));
}

async function reviewNoGo({ storyId }) {
  return post(card([
    header({ tone: 'blocked', icon: '❌', stage: 'Action required', title: 'Code review: NO-GO', subtitle: storyId }),
    facts([['Story', storyId], ['Result', 'NO-GO — critical findings']]),
    next(`fix the critical findings, then /evyasys:Build ${storyId}`),
  ]));
}

async function devFinished({ storyId, title, epicId, pmId, verdict, testsMode, checks, filesChanged, commitSha, branch, critical, important }) {
  const cfg = await loadConfig();
  const partial = verdict && verdict !== 'SUCCESS';
  const checkLine = (checks || []).length > 0 ? checks.map(c => `${gateIcon(c.status)} ${c.name}`).join('  ·  ') : null;
  const testLine = testsMode === 'write' ? 'Written and passing' : (testsMode === 'skip' ? 'Skipped by choice' : null);
  return post(card([
    header({ tone: partial ? 'progress' : 'good', icon: '🔀', stage: 'Build complete', title: `Ready for QA — ${storyId}`, subtitle: title }),
    facts([
      ['Epic', epicId], ['Verdict', verdict ? (partial ? `${verdict} — review the notes` : verdict) : null], ['Checks', checkLine], ['Unit tests', testLine],
      filesChanged !== undefined ? ['Files changed', filesChanged] : null,
      ['Review findings', critical !== undefined ? `${critical} critical · ${important || 0} important` : null],
      ['Code', commitSha ? `Commit ${String(commitSha).slice(0, 7)}${branch ? ` on ${branch}` : ''}` : (filesChanged !== undefined ? 'In the working tree (not committed)' : null)],
      pmId ? ['Board', idLink(cfg, pmId)] : null,
    ]),
    next(`/evyasys:Qa signoff ${storyId}`),
  ], [openAction(cfg, pmId)]));
}

// ── QA ────────────────────────────────────────────────────────────────────────

async function qaStarted({ storyId, title, pmId }) {
  const cfg = await loadConfig();
  return post(card([
    header({ tone: 'progress', icon: '🧪', stage: 'QA', title: `QA started — ${storyId}`, subtitle: title }),
    facts([['Story', storyId], ['Status', 'In QA'], ['Test plan', 'Saved in the repository'], pmId ? ['Board', idLink(cfg, pmId)] : null]),
    next(`run the cases, then /evyasys:Qa signoff ${storyId}`),
  ], [openAction(cfg, pmId)]));
}

function appQaCard(cfg, { storyId, readiness, totals, env, build, reasons }) {
  const verdict = readiness || 'CONDITIONAL';
  const tone = verdict === 'GO' ? 'good' : (verdict === 'NO-GO' ? 'blocked' : 'progress');
  const icon = verdict === 'GO' ? '🟢' : (verdict === 'NO-GO' ? '🔴' : '🟡');
  const t = totals || {};
  return card([
    header({ tone, icon, stage: 'QA run', title: `${verdict} — ${storyId}`, subtitle: [env, build ? `build ${build}` : null].filter(Boolean).join(' · ') }),
    facts([
      ['Readiness', verdict],
      t.total !== undefined ? ['Executed', `${t.executedPct}% of ${plural(t.total, 'case')}`] : null,
      t.total !== undefined ? ['Result', `${t.Pass} passed · ${t.Fail} failed · ${t.Blocked + t.Skipped} not run here`] : null,
      t.p0Failing !== undefined ? ['P0 failing', t.p0Failing] : null,
    ]),
    (reasons || []).length > 0 ? note((reasons || []).map(r => `• ${r}`).join('\n')) : null,
  ]);
}

async function qaFinished({ storyId, title, pmId, cases, acs, gates, lowDefects, readiness, totals, env, build, reasons }) {
  const cfg = await loadConfig();
  if (readiness) return post(appQaCard(cfg, { storyId, readiness, totals, env, build, reasons }));
  const gateLine = gates ? Object.entries({ Security: gates.security, Performance: gates.performance, Accessibility: gates.accessibility, 'Data integrity': gates.dataIntegrity }).map(([k, v]) => `${k} ${gateIcon(v)}`).join('  ·  ') : null;
  return post(card([
    header({ tone: 'good', icon: '🚢', stage: 'Released', title: `Done — ${storyId}`, subtitle: title }),
    facts([
      ['Status', 'Done'], cases ? ['Test cases', `${cases.passed} of ${cases.total} passed`] : null, acs ? ['Acceptance criteria', `${acs.passed} of ${acs.total} covered`] : null,
      ['Gates', gateLine], lowDefects ? ['Open defects', `${plural(lowDefects, 'low-severity defect')} for the next sprint`] : null,
      ['Release notes', 'Saved in the repository'], pmId ? ['Board', idLink(cfg, pmId)] : null,
    ]),
    next(`/evyasys:Qa release ${storyId} …  to compile the release notes PDF`),
  ], [openAction(cfg, pmId)]));
}

async function bugFound({ storyId, count, criticalCount, clusters, env, build, draftsFile }) {
  const cfg = await loadConfig();
  const critical = criticalCount && criticalCount > 0;
  const list = Array.isArray(clusters) ? clusters : [];
  return post(card([
    header({ tone: critical ? 'blocked' : 'progress', icon: '🐛', stage: critical ? 'Action required' : 'QA finding', title: `${plural(count || list.length, 'defect candidate')} found`, subtitle: [storyId, env, build ? `build ${build}` : null].filter(Boolean).join(' · ') }),
    facts([['Critical / High', critical ? `${criticalCount} — ${storyId} stays In QA` : 'none'], ['Grouping', 'one candidate per root cause'], ['Status', 'Drafted — nothing is filed until approved']]),
    table('Defect candidates', [{ title: 'Draft', width: 'auto' }, { title: 'Defect', width: 'stretch' }, { title: 'Severity', width: 'auto' }, { title: 'Cases', width: 'auto' }],
      list.map(c => [c.id, c.title, ['', '1 Critical', '2 High', '3 Medium', '4 Low'][c.severity] || c.severity, c.cases])),
    next(draftsFile ? `review ${draftsFile} and approve what should be filed in ${boardName(cfg)}` : `approve what should be filed in ${boardName(cfg)}`),
  ]));
}

async function releaseGenerated({ storyId, storyCount, version, pdfFile, executiveSummary, epicGroups, qualityGates, knownIssues }) {
  const g = qualityGates || {};
  const gateLine = [`Security ${gateIcon(g.security)}`, `Performance ${gateIcon(g.performance)}`, `Accessibility ${gateIcon(g.accessibility)}`, `Data integrity ${gateIcon(g.dataIntegrity)}`].join('  ·  ');
  const rows = (epicGroups || []).flatMap(eg => (eg.stories || []).map(s => [s.id, s.title || '—', s.storyPoints ? `${s.storyPoints} SP` : '—', s.summary || '']));
  return post(card([
    header({ tone: 'good', icon: '🚀', stage: 'Release', title: `${storyId}${version ? ` — v${version}` : ''}`, subtitle: storyCount ? plural(storyCount, 'story') : null }),
    facts([['Version', version ? `v${version}` : null], ['Stories', storyCount], ['Gates', gateLine], pdfFile ? ['PDF', pdfFile] : null]),
    executiveSummary ? note(executiveSummary) : null,
    table("What's in this release", [{ title: 'Story', width: 'auto' }, { title: 'Title', width: 'stretch' }, { title: 'Size', width: 'auto' }, { title: 'What changed', width: 'stretch' }], rows),
    (knownIssues || []).length > 0 ? note(`⚠️ Known issues: ${knownIssues.join(' · ')}`, 'Attention') : null,
  ]));
}

// ── Pull requests ─────────────────────────────────────────────────────────────

const bulletList = (items) => (Array.isArray(items) && items.length > 0 ? items.map(i => `• ${i}`).join('\n') : null);

async function prRaised({ storyId, title, epicId, pmId, prUrl, prNumber, branch, base, passRate, verdict, filesChanged, deployment, regression, risks, skipped, notDone }) {
  const cfg = await loadConfig();
  const flagged = (notDone || []).length + (skipped || []).length;
  return post(card([
    header({ tone: flagged > 0 ? 'progress' : 'good', icon: '🔀', stage: 'Pull request', title: `PR #${prNumber} ready for review — ${storyId}`, subtitle: title }),
    facts([
      ['Epic', epicId], ['Branch', branch && base ? `${branch} → ${base}` : branch], ['Tests', passRate], ['Verdict', verdict],
      filesChanged !== undefined ? ['Files changed', filesChanged] : null,
      ['Regression checked', (regression || []).length > 0 ? plural(regression.length, 'area') : null],
      ['Skipped / not done', flagged > 0 ? `${(skipped || []).length} skipped · ${(notDone || []).length} not done` : 'nothing'],
      pmId ? ['Board', idLink(cfg, pmId)] : null,
    ]),
    (deployment || []).length > 0 ? note(`🚦 Before any environment:\n${bulletList(deployment)}`, 'Attention') : null,
    (risks || []).length > 0 ? note(`⚠️ Risks:\n${bulletList(risks)}`) : null,
    next('a reviewer checks the pull request — it is merged only by a person, after review'),
  ], [prUrl ? { type: 'Action.OpenUrl', title: `Open PR #${prNumber}`, url: prUrl } : null, openAction(cfg, pmId)]));
}

async function prBlocked({ storyId, title, pmId, actions }) {
  const cfg = await loadConfig();
  return post(card([
    header({ tone: 'blocked', icon: '🛑', stage: 'Action required', title: `No pull request yet — ${storyId}`, subtitle: title }),
    facts([['Status', 'Stays In Progress'], ['Why', 'the report is incomplete or something is not green'], pmId ? ['Board', idLink(cfg, pmId)] : null]),
    note(bulletList(actions), 'Attention'),
    next(`fix the points above, then run /evyasys:Build ${storyId} again`),
  ], [openAction(cfg, pmId)]));
}

async function prReviewed({ storyId, title, pmId, prUrl, prNumber, decision, blockers, questions, quality }) {
  const cfg = await loadConfig();
  const blocking = (blockers || []).length > 0;
  return post(card([
    header({ tone: blocking ? 'blocked' : ((questions || []).length > 0 ? 'progress' : 'good'), icon: '🔎', stage: 'PR review', title: `${decision || 'Reviewed'} — ${storyId}`, subtitle: title }),
    facts([['Blocking', (blockers || []).length], ['Quality / standards', (quality || []).length], ['Questions', (questions || []).length], pmId ? ['Board', idLink(cfg, pmId)] : null]),
    blocking ? note(`🚫 Fix before merge:\n${bulletList(blockers)}`, 'Attention') : null,
    (questions || []).length > 0 ? note(`❓ Questions:\n${bulletList(questions)}`) : null,
    next(blocking ? 'fix the blocking points on the branch, then run /evyasys:Build ' + storyId + ' again' : 'a person decides on the merge'),
  ], [prUrl ? { type: 'Action.OpenUrl', title: `Open PR${prNumber ? ` #${prNumber}` : ''}`, url: prUrl } : null, openAction(cfg, pmId)]));
}

// ── After a merge (server automation) ─────────────────────────────────────────

const openPullRequest = (url, number) => (url ? { type: 'Action.OpenUrl', title: `Open PR #${number}`, url } : null);

function mergedStories(cfg, stories) {
  return table('Stories', [{ title: 'Story', width: 'auto' }, { title: 'Title', width: 'stretch' }, { title: boardName(cfg), width: 'auto' }],
    stories.map(s => [s.storyId, s.title || '—', s.pmId ? idLink(cfg, s.pmId) : 'local']));
}

async function prMerged({ stories, prUrl, prNumber, branch, state, assignee, security }) {
  const cfg = await loadConfig();
  return post(card([
    header({ tone: 'good', icon: '🧪', stage: 'Merged', title: `${plural(stories.length, 'story')} ready to test`, subtitle: `PR #${prNumber} is now in ${branch}` }),
    facts([state ? ['Status', state] : null, assignee ? ['Tester', assignee] : null, security ? ['Security check', security] : null]),
    mergedStories(cfg, stories),
    next(`/evyasys:Qa signoff ${stories[0].storyId}`),
  ], [openPullRequest(prUrl, prNumber), openAction(cfg, stories[0].pmId)]));
}

async function released({ stories, prUrl, prNumber, branch, state, assignee, security, releaseUrl, unsigned, bringBackTo }) {
  const cfg     = await loadConfig();
  const flagged = (unsigned || []).length > 0;
  const news    = stories.filter(s => s.news).slice(0, MAX_NEWS).map(s => `${s.storyId}: ${s.news}`);
  return post(card([
    header({ tone: flagged ? 'progress' : 'good', icon: '🚀', stage: 'Released', title: `${plural(stories.length, 'story')} live`, subtitle: `PR #${prNumber} is now in ${branch}` }),
    facts([state ? ['Status', state] : null, assignee ? ['Owner', assignee] : null, security ? ['Security check', security] : null]),
    mergedStories(cfg, stories),
    news.length > 0 ? note(`✨ What is new:\n${bulletList(news)}`) : null,
    flagged ? note(`⚠️ Released without a QA sign-off: ${unsigned.join(', ')}`, 'Attention') : null,
    bringBackTo ? note(`⚠️ This was a hotfix. Bring it into ${bringBackTo} too, or the next release brings the problem back.`, 'Attention') : null,
  ], [releaseUrl ? { type: 'Action.OpenUrl', title: 'Release note', url: releaseUrl } : null, openPullRequest(prUrl, prNumber), openAction(cfg, stories[0].pmId)]));
}

// ── Event dispatch ────────────────────────────────────────────────────────────

const EVENT_MAP = {
  'story-created':          (p) => storyCreated(p),
  'epics-created':          (p) => epicsCreated(p),
  'stories-batch-created':  (p) => storiesBatchCreated(p),
  'subtasks-created':       (p) => subtasksCreated(p),
  'subtasks-batch-created': (p) => subtasksBatchCreated(p),
  'design-final':           (p) => designFinal(p),
  'dev-kickoff':            (p) => devKickoff(p),
  'review-passed':          (p) => reviewPassed(p),
  'review-no-go':           (p) => reviewNoGo(p),
  'dev-finished':           (p) => devFinished(p),
  'qa-started':             (p) => qaStarted(p),
  'qa-finished':            (p) => qaFinished(p),
  'bug-found':              (p) => bugFound(p),
  'release-generated':      (p) => releaseGenerated(p),
  'pr-raised':              (p) => prRaised(p),
  'pr-blocked':             (p) => prBlocked(p),
  'pr-reviewed':            (p) => prReviewed(p),
  'pr-merged':              (p) => prMerged(p),
  'released':               (p) => released(p),
};

/** Called by notify-adapter with { event, storyId, ...extras }. */
function send({ event, storyId, ...extras }) {
  const fn = EVENT_MAP[event];
  if (!fn) return Promise.resolve({ skipped: true, reason: `Unknown event: ${event}` });
  return fn({ storyId, ...extras });
}

// ── CLI entry ─────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) { out[argv[i].slice(2)] = argv[++i]; } else { out._.push(argv[i]); }
  }
  return out;
}

if (require.main === module) {
  const sub  = process.argv[2];
  const args = parseArgs(process.argv.slice(3));
  const fn   = EVENT_MAP[sub];
  if (!fn) {
    console.error(`Unknown subcommand: ${sub}`);
    console.error(`Valid: ${Object.keys(EVENT_MAP).join(', ')}`);
    process.exit(2);
  }
  fn({
    storyId: args.id, file: args.file,
    count: args.count ? Number(args.count) : undefined,
    criticalCount: args['critical-count'] ? Number(args['critical-count']) : undefined,
    storyCount: args['story-count'] ? Number(args['story-count']) : undefined,
    version: args.version, pdfFile: args['pdf-file'],
    stories: args.stories ? JSON.parse(args.stories) : undefined,
    sharedTasks: args['shared-tasks'] ? JSON.parse(args['shared-tasks']) : undefined,
    crossStoryFlags: args['cross-flags'] ? JSON.parse(args['cross-flags']) : undefined,
    projectName: args['project-name'],
  })
    .then(r => console.log(JSON.stringify(r, null, 2)))
    .catch(e => { console.error(e.message); process.exit(1); });
}

module.exports = {
  send, card, workItemUrl,
  storyCreated, epicsCreated, storiesBatchCreated, subtasksCreated, subtasksBatchCreated, designFinal, devKickoff, reviewPassed, reviewNoGo,
  devFinished, qaStarted, qaFinished, bugFound, releaseGenerated,
};
