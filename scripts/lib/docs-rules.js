/**
 * The sentences in the documents that must not change silently: recorded decisions, critical business rules, hard rules, security rules.
 *
 * Two uses, both without a model:
 *   against       does this request touch one of them? Asked before any code is written.
 *   changedRules  would this new version of a document change one of them? Asked before it is written.
 *
 * A request is compared by its words, so it finds what is probably meant, not what is certain: the person is shown the sentence and decides.
 * Two versions of a document are compared sentence by sentence, and every difference in what is said counts, also a sentence that is new. Only the
 * evidence is left out: a file and line in brackets, a line number that moved, a path that `correct` puts right.
 *
 * API:
 *   against(repoRoot, text)                       → [{ id, text, at, kind: 'decision'|'rule' }]   at = file:line · best match first, three at most
 *   changedRules(doc, after, { files?, correct? }) → [{ section, now|null, next|null, line }]   doc from docs-map.documents, after = its new text
 *                                                    now null: a new sentence · next null: the sentence goes · files: names of the source files
 *   withoutRuleChanges(part, sections)            → the new sections without these: the rules in them stay as they are
 *   renderQuestion(changes, { at, why })          → how it is now, what would change, what to choose
 */
const fs   = require('fs');
const path = require('path');
const map  = require('./docs-map');
const arch = require('./arch-model');
const { markdownParts, FRONT } = require('./docs-merge');

const RULE_HEAD  = /critical business rule|must not break|hard rules?|\bnever\b|\bdecided\b|\bdecisions?\b|\brules?\b|\bmust\b/i;
const RULE_DOCS  = new Set(['business-rules.md', 'SECURITY.md', 'DATA_PROTECTION.md', 'project-boundaries.md']);
const NOT_A_RULE = /^\s*(?:#|```|\|[\s:|-]+\|?\s*$|<!--)|^\s*\*\*[^*]+\?\*\*\s*$/;
const REFERENCE  = /`?([\w@.*/-]+\.[A-Za-z]\w{0,7})(?::\d+(?:-\d+)?)?`?/g;
const EVIDENCE   = new RegExp(`\\((?:see\\s+)?${REFERENCE.source}(?:\\s*(?:[,;]|and)\\s*${REFERENCE.source})*\\)`, 'gi');
const CHANGE_RE  = /\b(add|allow|always|build|change|convert|delete|disable|drop|enable|fix|implement|increase|let|lower|make|migrate|move|never|permit|raise|reduce|refactor|remove|rename|replace|set|show|skip|stop|store|support|switch|turn|update|use|write)\b/i;
const STOP_WORDS = new Set('the and for with that this from into when then than are was were has have had must should would could will can cannot not only also its their they them there which while each every any all one two per our your you please change make add use set via about after before'.split(' '));
// A sentence about an amount is touched by a request about an amount, not by every request about the same thing.
const AMOUNT_RE  = /\d|\b(?:at (?:least|most)|limit|maximum|minimum)\b/i;
const MORE_RE    = /\d|\b(?:all|any|as (?:many|much)|at (?:least|most)|big(?:ger)?|bulk|decrease|double|drop|every|extend|fewer|high(?:er)?|increase|large(?:r)?|less|limits?|long(?:er)?|lots?|low(?:er)?|many|max\w*|min\w*|more|multiple|no longer|raise|reduce|remove|several|short(?:er)?|skip|small(?:er)?|stop|twice|unlimited|without)\b/i;
const MIN_RULE   = 6;
const MIN_COMMON = 2;
const MIN_SHARE  = 0.34;
const MAX_FOUND  = 3;
const MAX_QUOTE  = 260;

const quote = text => { const one = String(text).replace(/\s+/g, ' ').trim(); return one.length > MAX_QUOTE ? `${one.slice(0, MAX_QUOTE - 1)}…` : one; };
/** `word.word` alone is a name in the code (`crypto.encrypt`), which is what a rule is about; only a path or the name of a source file is a reference. */
const isReference = (name, files) => name.includes('/') || files.has(name);
const withoutEvidence = (text, files) => String(text)
  .replace(EVIDENCE, whole => ([...whole.matchAll(REFERENCE)].every(m => isReference(m[1], files)) ? ' ' : whole))
  .replace(REFERENCE, (whole, name) => (isReference(name, files) ? name : whole));
const NO_FILES = new Set();
const plain = (text, files = NO_FILES) => withoutEvidence(text, files).replace(/[`*_|]/g, ' ').replace(/^\s*(?:>\s*)*(?:(?:[-+]|\d+\.)\s+)?/, '').replace(/\s+/g, ' ').replace(/ (?=[.,;:](?:\s|$))/g, '').trim();
/** What a sentence says, whatever its punctuation looks like. A sign inside or before a word (`!locked`, `-5`, `0.5`) belongs to what it says. */
const same  = (text, files) => plain(text, files).toLowerCase().replace(/["'“”‘’()]/g, ' ').replace(/[.,;:]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
const stem  = word => word.replace(/(?:ies)$/, 'y').replace(/(?:ing|ed|es|s|al)$/, '');
const words = text => new Set((plain(text).replace(/\S*\/\S*\.\w+/g, ' ').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(w => !STOP_WORDS.has(w)).map(stem));

const isRuleDoc = doc => doc.kind === 'rule' || RULE_DOCS.has(doc.name);

/** The rule sentences of a text: { text, offset } with the line below the start of the text. A lone sub-heading is read with the sentence under it. */
function sentences(text) {
  let fenced = false;
  return String(text).split('\n').map((line, offset) => {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
    return { text: line, offset, use: !fenced && !NOT_A_RULE.test(line) && plain(line).length >= MIN_RULE };
  }).filter(s => s.use);
}

const ruleSections = doc => doc.sections.filter(s => isRuleDoc(doc) || RULE_HEAD.test(s.key));

function decisions(repoRoot) {
  return ['architecture', 'security'].flatMap(domain => {
    const file = path.join(arch.clientDir(repoRoot, domain), arch.OVERRIDES_FILE);
    const rows = fs.existsSync(file) ? arch.LF(fs.readFileSync(file, 'utf8')).split('\n') : [];
    const rel  = path.relative(repoRoot, file).split(path.sep).join('/');
    return arch.listDecisions(repoRoot, domain).filter(d => !d.topic.startsWith('declined-')).map(d => ({
      id: d.id, kind: 'decision', text: `${d.topic}: ${d.rule}`, at: `${rel}:${rows.findIndex(r => r.startsWith(`- ${d.id} |`)) + 1}`,
    }));
  });
}

function rules(repoRoot) {
  return map.documents(repoRoot).flatMap(doc => ruleSections(doc).flatMap(s => sentences(s.text).map(r => ({
    id: `${doc.id}:${s.line + r.offset}`, kind: 'rule', text: plain(r.text), at: `${doc.id}:${s.line + r.offset}`,
  }))));
}

function against(repoRoot, text) {
  if (!CHANGE_RE.test(String(text))) return [];
  const asked = words(text);
  const more  = MORE_RE.test(String(text));
  const found = [...decisions(repoRoot), ...rules(repoRoot)].map(rule => {
    const own    = words(rule.text);
    const common = [...own].filter(w => asked.has(w)).length;
    return { rule, common, share: own.size === 0 ? 0 : common / own.size };
  }).filter(m => m.common >= MIN_COMMON && m.share >= MIN_SHARE && (more || !AMOUNT_RE.test(m.rule.text))).sort((a, b) => b.common - a.common || b.share - a.share);
  const seen = new Set();
  return found.map(m => ({ ...m.rule, text: quote(m.rule.text) })).filter(r => !seen.has(same(r.text)) && seen.add(same(r.text))).slice(0, MAX_FOUND);
}

function changedRules(doc, after, { files = NO_FILES, correct = text => text } = {}) {
  const idOf    = text => same(text, files);
  const show    = text => quote(plain(text, files));
  const rulesIn = sections => ruleSections({ ...doc, sections }).flatMap(s => sentences(s.text).map(r => ({ section: s.key, text: r.text, line: s.line + r.offset })));
  const idsOf   = text => new Set(text.split('\n').map(idOf));
  const parts   = markdownParts(after).filter(p => !p.key.startsWith(FRONT)).map(p => ({ key: p.key, line: 0, text: p.lines.join('\n') }));
  const [had, has] = [idsOf(correct(doc.text)), idsOf(after)];
  const gone    = rulesIn(doc.sections).filter(r => !has.has(idOf(correct(r.text))));
  const fresh   = rulesIn(parts).filter(r => !had.has(idOf(r.text)));

  const taken   = new Set();
  const nearest = (text) => {
    const own  = words(text);
    const best = fresh.filter(r => !taken.has(r)).map(r => ({ r, common: [...words(r.text)].filter(w => own.has(w)).length })).sort((x, y) => y.common - x.common)[0];
    if (!best || (best.common < MIN_COMMON && gone.length + fresh.length > 2)) return null;
    taken.add(best.r);
    return show(best.r.text);
  };
  const altered = gone.map(r => ({ section: r.section, now: show(r.text), next: nearest(r.text), line: r.line }));
  return [...altered, ...fresh.filter(r => !taken.has(r)).map(r => ({ section: r.section, now: null, next: show(r.text), line: null }))];
}

function withoutRuleChanges(part, sections) {
  const kept = markdownParts(part).filter(p => !p.key.startsWith(FRONT) && !sections.includes(p.key));
  return kept.map(p => p.lines.join('\n')).join('\n');
}

function renderQuestion(changes, { at, why }) {
  const describe = c => (c.now === null
    ? [`  New, not in the document today: "${c.next}"`]
    : [`  Now (line ${c.line}): "${c.now}"`, `  With the new code: ${c.next ? `"${c.next}"` : 'this no longer holds, so the sentence would go'}`]);
  return [
    changes.every(c => c.now === null) ? `This change adds to the rules in ${at}.` : `This change goes against what ${at} says.`,
    ...changes.flatMap(describe),
    ...(why ? [`  Why: ${quote(why)}`] : []),
    '  1. The rules change as shown, and the document is updated.   2. The rules stay, and the code is corrected.   3. The rules stay, this is one exception that gets recorded.',
    '  yes = 1 · no = 2 or 3 (the document keeps its rules)',
  ].join('\n');
}

module.exports = { against, changedRules, withoutRuleChanges, renderQuestion };
