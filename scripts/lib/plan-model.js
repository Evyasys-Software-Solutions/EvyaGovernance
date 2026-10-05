/**
 * Vocabulary shared by every part of /evyasys:Plan: task layers and task IDs.
 *
 * One definition, so adding a layer is a single edit — the linter accepts it and the PM sync maps it
 * to a PM-side activity without further changes. Pure; no I/O.
 *
 * API:
 *   LAYER_ACTIVITY        → { layer: activity } for BE / FE / DB / QA / FULLSTACK / DEVOPS
 *   taskIdOf(storyId, n)  → 'EVYA-1042-T3'
 */

const LAYER_ACTIVITY = {
  BE:        'Development',
  FE:        'Development',
  DB:        'Development',
  FULLSTACK: 'Development',
  QA:        'Testing',
  DEVOPS:    'Deployment',
};

function taskIdOf(storyId, n) {
  return `${storyId}-T${n}`;
}

module.exports = { LAYER_ACTIVITY, taskIdOf };
