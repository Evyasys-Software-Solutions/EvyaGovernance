/**
 * Read the totals out of a test runner's final output — so a pull request can say "42 of 43 passed (97.7%)" from what the runner
 * printed, never from what an agent claims. Pure; no I/O.
 *
 * Recognised: node:test / TAP, Jest, Vitest, Mocha, pytest, .NET (dotnet test), Maven Surefire, Go (-v). Anything else → null,
 * and the caller reports "totals unavailable" instead of guessing.
 *
 * API:
 *   parseTestSummary(output)  → { runner, total, passed, failed, skipped, executed, passRate } | null
 *      executed = passed + failed;  passRate = passed / executed × 100 (one decimal), null when nothing executed
 */

const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

const num = (text) => (text === undefined ? 0 : Number(text));

const PARSERS = [
  {
    runner: 'node:test',
    read: (t) => {
      const pass = t.match(/^\s*[ℹ#]\s*pass\s+(\d+)/m);
      const fail = t.match(/^\s*[ℹ#]\s*fail\s+(\d+)/m);
      if (!pass || !fail) return null;
      const skipped   = t.match(/^\s*[ℹ#]\s*skipped\s+(\d+)/m);
      const cancelled = t.match(/^\s*[ℹ#]\s*cancelled\s+(\d+)/m);
      return { passed: num(pass[1]), failed: num(fail[1]) + num(cancelled && cancelled[1]), skipped: num(skipped && skipped[1]) };
    },
  },
  {
    runner: 'jest',
    read: (t) => {
      const line = t.match(/^\s*Tests:\s+(.+)$/m);
      if (!line) return null;
      const pick = (word) => num((line[1].match(new RegExp(`(\\d+)\\s+${word}`)) || [])[1]);
      return { passed: pick('passed'), failed: pick('failed'), skipped: pick('skipped') + pick('todo') };
    },
  },
  {
    runner: 'vitest',
    read: (t) => {
      const line = t.match(/^\s*Tests\s+(.+?)\s+\(\d+\)\s*$/m);
      if (!line) return null;
      const pick = (word) => num((line[1].match(new RegExp(`(\\d+)\\s+${word}`)) || [])[1]);
      return { passed: pick('passed'), failed: pick('failed'), skipped: pick('skipped') + pick('todo') };
    },
  },
  {
    runner: 'mocha',
    read: (t) => {
      const passing = t.match(/^\s*(\d+)\s+passing\b/m);
      if (!passing) return null;
      const failing = t.match(/^\s*(\d+)\s+failing\b/m);
      const pending = t.match(/^\s*(\d+)\s+pending\b/m);
      return { passed: num(passing[1]), failed: num(failing && failing[1]), skipped: num(pending && pending[1]) };
    },
  },
  {
    runner: 'pytest',
    read: (t) => {
      const line = t.match(/^=+\s*(.*?\b(?:passed|failed|error|errors|skipped)\b.*?)\s+in\s+[\d.]+s.*=+\s*$/m);
      if (!line) return null;
      const pick = (word) => num((line[1].match(new RegExp(`(\\d+)\\s+${word}`)) || [])[1]);
      return { passed: pick('passed'), failed: pick('failed') + pick('errors?'), skipped: pick('skipped') + pick('xfailed') };
    },
  },
  {
    runner: 'dotnet',
    read: (t) => {
      const line = t.match(/(?:Passed|Failed)!\s*-\s*Failed:\s*(\d+),\s*Passed:\s*(\d+),\s*Skipped:\s*(\d+)/i);
      return line ? { passed: num(line[2]), failed: num(line[1]), skipped: num(line[3]) } : null;
    },
  },
  {
    runner: 'maven',
    read: (t) => {
      const all = [...t.matchAll(/Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+),\s*Skipped:\s*(\d+)\s*$/gm)];
      if (all.length === 0) return null;
      const last = all[all.length - 1];
      const total = num(last[1]);
      const failed = num(last[2]) + num(last[3]);
      return { passed: Math.max(0, total - failed - num(last[4])), failed, skipped: num(last[4]) };
    },
  },
  {
    runner: 'go',
    read: (t) => {
      const passed = (t.match(/^\s*--- PASS:/gm) || []).length;
      const failed = (t.match(/^\s*--- FAIL:/gm) || []).length;
      const skipped = (t.match(/^\s*--- SKIP:/gm) || []).length;
      return passed + failed + skipped > 0 ? { passed, failed, skipped } : null;
    },
  },
];

function parseTestSummary(output) {
  const text = String(output || '').replace(ANSI_RE, '');
  for (const parser of PARSERS) {
    const counts = parser.read(text);
    if (!counts) continue;
    const executed = counts.passed + counts.failed;
    return {
      runner: parser.runner,
      total: executed + counts.skipped,
      passed: counts.passed,
      failed: counts.failed,
      skipped: counts.skipped,
      executed,
      passRate: executed === 0 ? null : Math.round((counts.passed / executed) * 1000) / 10,
    };
  }
  return null;
}

module.exports = { parseTestSummary };
