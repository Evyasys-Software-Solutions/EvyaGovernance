/**
 * Probes for external tools, with the answer cached for the life of the process.
 *
 * Not pure — it starts a short child process once — which is why it is kept apart from the
 * detection logic. Never uses a shell, so nothing here can interpret metacharacters.
 *
 * API:
 *   pythonCommand() → 'python' when it runs, otherwise 'python3'
 */
const { spawnSync } = require('child_process');

let python = null;

function pythonCommand() {
  if (!python) python = spawnSync('python', ['--version'], { stdio: 'ignore' }).status === 0 ? 'python' : 'python3';
  return python;
}

module.exports = { pythonCommand };
