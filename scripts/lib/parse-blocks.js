/**
 * Shared parsers for the agent output contract (manifest comment + delimited blocks).
 *
 *   <!-- TAG { json } -->                      → parseManifest(text, 'TAG')
 *   === EVYA_KIND: id ===  …  === END_EVYA_KIND: id ===  → parseDelimitedBlocks(text, 'KIND')
 *
 * Unlike the per-hook parsers, failures are reported (invalid JSON, unterminated
 * block) so a truncated agent response is never mistaken for an empty one.
 * Pure and stateless — no I/O, no logging.
 */

function parseManifest(text, tag) {
  const source = String(text || '');
  const open   = source.match(new RegExp(`<!--\\s*${tag}\\s`));
  if (!open) return { value: null, error: `No ${tag} manifest found in agent output.` };

  // Try each "-->" in turn: a title or rationale containing "A --> B" must not truncate the JSON.
  const from = open.index + open[0].length;
  let   last = null;
  for (let end = source.indexOf('-->', from); end !== -1; end = source.indexOf('-->', end + 3)) {
    try {
      return { value: JSON.parse(source.slice(from, end).trim()), error: null };
    } catch (err) {
      last = err;
    }
  }
  return { value: null, error: `${tag} manifest is not valid JSON: ${last ? last.message : 'comment not closed with -->'}` };
}

// Block ids are names or paths; a module such as "Tenant Database" contains a space.
const BLOCK_ID = '[\\w./ -]+?';

function parseDelimitedBlocks(text, kind) {
  const source      = String(text || '');
  const startRe     = new RegExp(`=== EVYA_${kind}: (${BLOCK_ID}) ===`, 'g');
  const anyStartRe  = new RegExp(`^=== EVYA_${kind}: (.+?) ===[ \\t]*$`, 'gm');
  const blocks      = {};
  const unterminated = [];
  let   sm;

  while ((sm = startRe.exec(source)) !== null) {
    const id     = sm[1].trim();
    const from   = sm.index + sm[0].length;
    const endTag = `=== END_EVYA_${kind}: ${sm[1]} ===`;
    const endIdx = source.indexOf(endTag, from);
    if (endIdx === -1) { unterminated.push(id); continue; }
    blocks[id] = source.slice(from, endIdx).replace(/^\r?\n/, '').replace(/\s+$/, '');
  }

  // A marker whose id uses other characters is not parsed; report it rather than drop it silently.
  const malformed = [];
  const idRe      = new RegExp(`^${BLOCK_ID}$`);
  while ((sm = anyStartRe.exec(source)) !== null) {
    if (!idRe.test(sm[1])) malformed.push(sm[1]);
  }

  return { blocks, unterminated, malformed };
}

/**
 * Per-story metadata comments: `<!-- TAG: STORYID { json } -->`. The delimiter ID is authoritative.
 * Returns { stories: [{ storyId, ...json } | { storyId, _parseError }] } in emission order.
 */
function parseStoryMeta(text, tag) {
  const source = String(text || '');
  const startRe = new RegExp(`<!--\\s*${tag}:\\s*([\\w-]+)\\s`, 'g');
  const stories = [];
  let sm;
  while ((sm = startRe.exec(source)) !== null) {
    const from = sm.index + sm[0].length;
    let parsed = null;
    let lastErr = null;
    for (let end = source.indexOf('-->', from); end !== -1 && parsed === null; end = source.indexOf('-->', end + 3)) {
      try { parsed = JSON.parse(source.slice(from, end).trim()); } catch (err) { lastErr = err; }
    }
    if (!parsed) {
      stories.push({ storyId: sm[1], _parseError: lastErr ? lastErr.message : 'comment not closed with -->' });
    } else {
      const mismatch = parsed.storyId && parsed.storyId !== sm[1];
      stories.push({ ...parsed, storyId: sm[1], ...(mismatch ? { _warning: `JSON storyId "${parsed.storyId}" differs from the block ID — using ${sm[1]}` } : {}) });
    }
  }
  return { stories };
}

/**
 * Artefact blocks: `=== EVYA_ARTEFACT: ID :: Name.md ===` … `=== END_EVYA_ARTEFACT: ID :: Name.md ===`.
 * Returns { artefacts: { ID: { 'Name.md': body } }, unterminated: ['ID :: Name.md'] }.
 */
function parseArtefactBlocks(text) {
  const source = String(text || '');
  const startRe = /=== EVYA_ARTEFACT:\s*([\w-]+)\s*::\s*([^\n=]+?)\s*===/g;
  const artefacts = {};
  const unterminated = [];
  let sm;
  while ((sm = startRe.exec(source)) !== null) {
    const [, id, name] = sm;
    const from = sm.index + sm[0].length;
    const end = source.indexOf(`=== END_EVYA_ARTEFACT: ${id} :: ${name} ===`, from);
    if (end === -1) { unterminated.push(`${id} :: ${name}`); continue; }
    (artefacts[id] = artefacts[id] || {})[name] = source.slice(from, end).replace(/^\r?\n/, '').replace(/\s+$/, '');
  }
  return { artefacts, unterminated };
}

module.exports = { parseManifest, parseDelimitedBlocks, parseStoryMeta, parseArtefactBlocks };
