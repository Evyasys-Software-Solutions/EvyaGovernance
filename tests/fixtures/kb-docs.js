/**
 * Compliant module knowledge for tests: a hub plus the eight standard documents (kb-standard.js), generated for any module name.
 */
const { STANDARD_DOCS } = require('../../scripts/lib/kb-standard');

const FRONT = (name, doc) => `---\nmodule: ${name}\ndoc: ${doc}\nupdated: 2026-12-15\nsources: src/${name}/**\n---\n`;
const FILLER = 'This section was checked against the code and states what it found, including where the answer is none. Each statement names its subject in full so it can be retrieved on its own.';
const BOTH   = (title) => `# ${title}\n\n## Frontend\n\n**What does the screen do?** ${FILLER}\n\n## Backend\n\n**What does the server do?** ${FILLER}\n`;

const BODIES = {
  fields:           (n) => `# ${n} — Fields and use cases\n\n## Fields\n\n**What is stored?** ${FILLER}\n\n## Use cases\n\n**What do people do?** ${FILLER}\n`,
  validations:      (n) => BOTH(`${n} — Validations`),
  calculations:     (n) => BOTH(`${n} — Calculations`),
  'business-rules': (n) => BOTH(`${n} — Business rules`),
  'linked-modules': (n) => `# ${n} — Linked modules\n\n## Linked modules\n\n**Which modules does it touch?** ${FILLER}\n`,
  history:          (n) => `# ${n} — History\n\n## Audit trail\n\n**What is recorded?** ${FILLER}\n\n## Messages and notifications\n\n**What is said?** ${FILLER}\n\n## Change log\n\n**How did it change?** ${FILLER}\n`,
  'how-to-use':     (n) => `# ${n} — How to use it\n\n## How to start\n\n**How do I begin?** ${FILLER}\n`,
  reuse:            (n) => `# ${n} — Reuse\n\n## Reusable parts\n\n**What can be reused?** ${FILLER}\n\n## Extension points\n\n**Where can it be extended?** ${FILLER}\n`,
};

/** { 'knowledge/modules/<name>/<file>': text } for the eight documents beside the overview. */
function moduleSet(name) {
  const docs = {};
  for (const [type, spec] of Object.entries(STANDARD_DOCS)) {
    if (spec.file) docs[`knowledge/modules/${name}/${spec.file}`] = `${FRONT(name, type)}\n${BODIES[type](name)}`;
  }
  return docs;
}

function hub(name, title = name) {
  return `---\nsummary: ${title} module\nmodule: ${name}\ndoc: overview\nupdated: 2026-12-15\nsources: src/${name}/**\n---\n\n# ${title} — Overview\n\n## Purpose\n\n${FILLER} It handles declarations for every office and the documents that go with them.\n\n## Terms\n\n| Term | Meaning |\n|---|---|\n| x | y |\n\n## Roles\n\n| Role | View |\n|---|---|\n| admin | yes |\n\n## Entities\n\n| Entity | What |\n|---|---|\n| a | b |\n\n## Critical Business Rules — MUST NOT BREAK\n\n### One document\nEach record has exactly one attachment.\n\n## Documents\n\nSee the other files.\n`;
}

module.exports = { moduleSet, hub };
