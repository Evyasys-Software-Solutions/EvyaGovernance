/**
 * Rules used by both halves of the /evyasys:Plan quality gate (plan-lint.js for stories,
 * plan-lint-tasks.js for tasks). Pure; no I/O.
 *
 * API:
 *   PLACEHOLDER_RE   unresolved template text (TBD / TODO / FIXME in capitals, {{TOKEN}}, [e.g. …])
 *   MIN_SECTION_LEN  a section shorter than this is treated as empty
 *   naReason(body)   the reason given after "N/A", or null when the section is not marked N/A
 */

const PLACEHOLDER_RE  = /\b(?:TBD|TODO|FIXME)\b|\{\{\s*[A-Z][A-Z_]*\s*\}\}|\[(?:e\.g\.|describe|name the|list)[^\]]*\](?!\()|lorem ipsum/;
const NA_RE           = /^\s*(?:n\/a|not applicable)\b[\s:—–-]*([\s\S]*)$/i;
const MIN_SECTION_LEN = 20;

function naReason(body) {
  const m = body.match(NA_RE);
  return m ? m[1].trim() : null;
}

module.exports = { PLACEHOLDER_RE, MIN_SECTION_LEN, naReason };
