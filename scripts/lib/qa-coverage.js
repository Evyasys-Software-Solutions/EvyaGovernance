/**
 * Coverage of the scenarios: how much of what was planned is written, run and passing — by layer, type and feature — plus the acceptance criteria
 * that have a passing scenario, the types a feature still lacks, a priority-weighted score and, when the project already produces one, code coverage.
 * Pure over rows (see qa-scenarios.js); the only file access is reading a coverage report the project's own tools wrote — nothing is instrumented here.
 *
 * Thresholds are advisory (`policy`): missing one is a note in the report, never a block. Sign-off keeps its own hard rules (qa-signoff.js).
 *
 * API: compute(rows, { acs, policy }) · codeCoverage(repoRoot) · render(result, { module }) · DEFAULT_POLICY
 */
const fs   = require('fs');
const path = require('path');
const { ACTIVE, AUTOMATED, LAYERS, TYPES, typeGaps } = require('./qa-scenarios');

const WEIGHT = { P0: 8, P1: 4, P2: 2, P3: 1 };
const DEFAULT_POLICY = { p0Pass: 100, acCovered: 100, weighted: 85 };
const pct = (n, d) => (d === 0 ? null : Math.round((n / d) * 100));

function bucket(rows) {
  const b = { active: 0, written: 0, passing: 0, failing: 0, blocked: 0, skipped: 0 };
  for (const r of rows) {
    b.active++;
    if (r.status === 'Passing') { b.passing++; b.written++; } else if (r.status === 'Failing') { b.failing++; b.written++; } else if (r.status === 'Written') b.written++;
    else if (r.status === 'Blocked') b.blocked++; else if (r.status === 'Skipped') b.skipped++;
  }
  return { ...b, automation: pct(b.written, b.active), pass: pct(b.passing, b.active) };
}

function compute(rows, { acs = [], policy = {} } = {}) {
  const pol    = { ...DEFAULT_POLICY, ...policy };
  const active = rows.filter(r => ACTIVE.has(r.status));
  const group  = key => Object.fromEntries([...new Set(active.map(r => r[key] || '(none)'))].sort().map(k => [k, bucket(active.filter(r => (r[key] || '(none)') === k))]));
  const auto   = active.filter(r => AUTOMATED.has(r.layer));
  const weight = r => WEIGHT[r.priority] || 2;
  const wAll   = active.reduce((s, r) => s + weight(r), 0);
  const wPass  = active.filter(r => r.status === 'Passing').reduce((s, r) => s + weight(r), 0);
  // With no list given, the criteria are the ones the scenarios cite (`· AC1, AC2` in Source).
  // A criterion belongs to its story (`E1:AC1`): AC1 of one story is not AC1 of another. A list given by hand may name `AC1` (any story) or `E1:AC1`.
  const storyOf = r => (/·/.test(r.source) ? r.source.split('·')[0].trim() : '');
  const citedBy = r => (r.source.match(/\bAC\d+\b/gi) || []).map(a => `${storyOf(r)}:${a.toUpperCase()}`);
  acs = acs.length > 0 ? acs : [...new Set(active.flatMap(citedBy))].sort();
  const covered = acs.filter(ac => active.some(r => r.status === 'Passing' && citedBy(r).some(k => k === ac || k.endsWith(`:${ac.toUpperCase()}`) || k === `:${ac.toUpperCase()}`)));
  const p0 = active.filter(r => r.priority === 'P0');
  const result = {
    total: bucket(active), automated: bucket(auto), proposed: rows.filter(r => r.status === 'Proposed').length, obsolete: rows.filter(r => r.status === 'Obsolete').length,
    byLayer: group('layer'), byType: group('type'), byFeature: group('feature'),
    ac: { total: acs.length, covered: covered.length, pct: pct(covered.length, acs.length), uncovered: acs.filter(a => !covered.includes(a)) },
    p0: { total: p0.length, passing: p0.filter(r => r.status === 'Passing').length, pct: pct(p0.filter(r => r.status === 'Passing').length, p0.length) },
    weighted: pct(wPass, wAll), gaps: typeGaps(rows, { roles: rows.some(r => r.role) }), notes: [],
  };
  if (result.p0.pct !== null && result.p0.pct < pol.p0Pass) result.notes.push(`P0 scenarios passing: ${result.p0.pct}% (aim ${pol.p0Pass}%)`);
  if (result.ac.pct !== null && result.ac.pct < pol.acCovered) result.notes.push(`acceptance criteria with a passing scenario: ${result.ac.pct}% (aim ${pol.acCovered}%)`);
  if (result.weighted !== null && result.weighted < pol.weighted) result.notes.push(`priority-weighted pass rate ${result.weighted}% (aim ${pol.weighted}%)`);
  for (const g of result.gaps.slice(0, 5)) result.notes.push(`${g.feature}: no ${g.missing.join(' / ')} scenario`);
  return result;
}

/** Line / statement coverage from a report the project already wrote; null when there is none. Parsed, never produced. */
function codeCoverage(repoRoot) {
  const read = rel => { try { return fs.readFileSync(path.join(repoRoot, rel), 'utf8'); } catch { return null; } };
  const summary = read('coverage/coverage-summary.json');
  if (summary) {
    try { const t = JSON.parse(summary).total; if (t && t.lines) return { source: 'coverage-summary.json', lines: t.lines.pct, branches: t.branches ? t.branches.pct : null }; } catch { /* next source */ }
  }
  const lcov = read('coverage/lcov.info');
  if (lcov) {
    const sum = re => [...lcov.matchAll(re)].reduce((s, m) => s + Number(m[1]), 0);
    const found = sum(/^LF:(\d+)/gm); const hit = sum(/^LH:(\d+)/gm);
    if (found > 0) return { source: 'lcov.info', lines: pct(hit, found), branches: null };
  }
  const xml = read('coverage/cobertura.xml') || read('coverage.xml');
  const rate = xml && /line-rate="([\d.]+)"/.exec(xml);
  return rate ? { source: 'cobertura', lines: Math.round(Number(rate[1]) * 100), branches: null } : null;
}

const cell = v => (v === null || v === undefined ? '—' : `${v}%`);
function table(title, groups) {
  const rows = Object.entries(groups);
  if (rows.length === 0) return [];
  return [`### ${title}`, '| | Scenarios | Written | Passing | Failing | Blocked | Automation | Pass |', '|---|---|---|---|---|---|---|---|',
    ...rows.map(([k, b]) => `| ${k} | ${b.active} | ${b.written} | ${b.passing} | ${b.failing} | ${b.blocked} | ${cell(b.automation)} | ${cell(b.pass)} |`), ''];
}

function render(result, { module = '', code = null } = {}) {
  const t = result.total;
  return [
    `# Test coverage${module ? ` — ${module}` : ''}`, '',
    `**${t.active} scenarios** · ${t.written} written · ${t.passing} passing · ${t.failing} failing · ${t.blocked} blocked · ${t.skipped} skipped${result.proposed ? ` · ${result.proposed} proposed (not counted)` : ''}`,
    `Automation ${cell(t.automation)} · Pass ${cell(t.pass)} · priority-weighted ${cell(result.weighted)} · P0 passing ${cell(result.p0.pct)} · acceptance criteria covered ${result.ac.total ? `${result.ac.covered}/${result.ac.total}` : '—'}${code ? ` · code lines ${code.lines}% (${code.source})` : ' · code coverage: n/a (no report found)'}`, '',
    ...table('By layer', Object.fromEntries(LAYERS.filter(l => result.byLayer[l]).map(l => [l, result.byLayer[l]]))),
    ...table('By type', Object.fromEntries(TYPES.filter(x => result.byType[x]).map(x => [x, result.byType[x]]))),
    ...table('By feature', result.byFeature),
    ...(result.notes.length ? ['### To look at (advisory — nothing is blocked)', ...result.notes.map(n => `- ${n}`), ''] : []),
  ].join('\n');
}

module.exports = { compute, codeCoverage, render, DEFAULT_POLICY };
