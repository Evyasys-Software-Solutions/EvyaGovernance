/**
 * Every sentence the person reads when documents follow the code (docs-sync.js), used by the docs-sync hook and by Build.
 *
 * API:
 *   renderUnusable(prepared) / renderRejected(rejected)     → what is wrong with the specialists' output
 *   askAboutRules(ctx, prepared) → Set of the documents whose rule stays      one confirmation for each document with a changed rule
 *   renderPlanned(prepared)                                 → for Build's confirmation: which documents follow, and which are still missing
 *   renderFinal({ prepared, result, refused })              → what was written, what stays open
 */
const rules = require('./docs-rules');

const short = id => id.replace(/^\.evyasys\//, '');

function renderUnusable({ problems, unterminated }) {
  return `The document update could not be used, and nothing was written:\n${[...problems, ...unterminated.map(id => `the part for ${id} is cut off`)].map(p => `  - ${p}`).join('\n')}\nAsk the specialist for the output again.`;
}

const renderRejected = rejected => `⚠️  Not used:\n${rejected.map(r => `  - ${short(r.id)}: ${r.reasons.join('; ')}`).join('\n')}`;

async function askAboutRules(ctx, prepared) {
  const refused = new Set();
  for (const { id, changes, why } of prepared.questions) {
    if (!(await ctx.confirm(rules.renderQuestion(changes, { at: short(id), why })))) refused.add(id);
  }
  return refused;
}

function renderPlanned({ plan, docs, rejected, problems, unterminated, questions }) {
  return [
    ...(docs.length > 0 ? [`Documents that follow the code: ${docs.map(d => `${short(d.id)} (${d.sections.join(', ')})`).join(' · ')}${questions.length > 0 ? `. ${questions.length} of them would change or add a rule, so I ask about that next` : ''}`] : []),
    ...[...problems, ...unterminated.map(id => `${id}: cut off`), ...rejected.map(r => `${short(r.id)}: ${r.reasons.join('; ')}`)].map(p => `    · 🚫 not written — ${p}`),
    ...plan.own.map(d => `    · ℹ️  ${d.id} is yours and names code that changed: ${d.files.join(', ')}`),
  ];
}

function renderFinal({ prepared, result, refused }) {
  const agreed = prepared.docs.filter(d => d.changes.length > 0 && prepared.agreed[d.id]);
  return [
    ...(result.written.length > 0 ? [`📚 Documents updated: ${result.written.map(id => { const doc = prepared.docs.find(d => d.id === id); return `${short(id)} (${doc.sections.join(', ')})`; }).join(' · ')}`] : []),
    ...Object.entries(prepared.unchanged).map(([id, reason]) => `＝ ${short(id)} stays as it is: ${reason}`),
    ...agreed.map(d => `📌 The rules in ${short(d.id)} changed, as you answered: "${prepared.agreed[d.id]}"\n${d.changes.map(c => `     ${c.now === null ? 'new' : `"${c.now}"`} → ${c.next ? `"${c.next}"` : 'taken out'}`).join('\n')}`),
    ...[...refused].map(id => `✋ ${short(id)} keeps its rule, so the code still says something else. Correct the code, or record the exception.`),
    ...result.kept,
    ...prepared.plan.own.map(d => `ℹ️  ${d.id} is yours, so it was not touched. It names code that changed: ${d.files.join(', ')}`),
    ...(result.left.filter(id => !refused.has(id)).length > 0 ? [`⚠️  Still to do: ${result.left.filter(id => !refused.has(id)).map(short).join(', ')}`] : []),
  ].join('\n');
}

module.exports = { renderUnusable, renderRejected, askAboutRules, renderPlanned, renderFinal };
