/**
 * Runs a skill's post-agent hook (skills/evyasys-<skill>/hooks.js) from the command line.
 *
 * Claude Code has no per-skill hook mechanism, so nothing invokes hooks.js by itself. After the agent
 * finishes a command it writes its complete output (the EVYAPLAN / EVYABUILD / EVYAQA / EVYADOCS blocks)
 * to a file and runs this script, which supplies the `ctx` the hook expects:
 *
 *   ctx.agentResult  the contents of --result (a file, or "-" for standard input — use it when the output holds secrets, as Setup's does)
 *   ctx.args         the command arguments after `--`
 *   ctx.send(text)   printed to stdout
 *   ctx.confirm(q)   answered from --answers, in the order the hook asks
 *
 * The hook is replay-safe: everything it does before its first confirmation is local and idempotent, and
 * every confirmation it asks is asked before the action it guards. When a confirmation has no answer yet
 * the script prints the question and exits 3; the agent asks the user, then runs the same command again
 * with the answers so far.
 *
 * Config source: the hook's own (env > ~/.evyasys/credentials > .evyasys/project.yaml > plugin defaults);
 * the repository is the current directory unless EVYASYS_REPO_ROOT is set (docs-sync also finds it from a folder below).
 *
 * CLI:
 *   node run-skill-hook.js <skill> --result <file | -> [--delete-result] [--answers yes,no,...] [-- <command args>]
 *   --delete-result removes the file when the run is over. It is kept while a confirmation is waiting (exit 3) or an answer did not match,
 *   because the same command is run again.
 *
 * Exit codes: 0 finished · 1 hook failed · 2 usage error · 3 waiting for a confirmation answer · 4 the agent's output was rejected (nothing saved;
 * the message printed says what to fix — ask the agent to re-emit, then run the hook again).
 */
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const { resolveRepoRoot } = require('../scripts/lib/config');
const { projectRoot }     = require('../scripts/lib/docs-map');

const EXIT_FAILED  = 1;
const EXIT_USAGE   = 2;
const EXIT_PENDING = 3;
const EXIT_REJECTED = 4;

// It runs by itself, wherever Claude stands at that moment; every other command is started in the project folder.
const FROM_ANYWHERE = 'docs-sync';
const STDIN         = '-';
const SKILL_NAME_RE = /^[a-z][a-z-]*$/;
const YES_RE        = /^(y|yes|true)$/i;
const NO_RE         = /^(n|no|false)$/i;

class ConfirmationPending extends Error {
  constructor(index, question, tags) {
    super(`confirmation ${index} is waiting for an answer`);
    this.index    = index;
    this.question = question;
    this.tags     = tags;
  }
}

class AnswerMismatch extends Error {}

// A short fingerprint of the question text: an answer written as "yes@<tag>" is only accepted for that exact question, so a re-run whose
// questions changed (board re-read, other clusters) can never apply an old answer to a different action.
const tagOf = question => crypto.createHash('sha1').update(String(question)).digest('hex').slice(0, 6);

function parseArgs(argv) {
  const separator = argv.indexOf('--');
  const own       = separator === -1 ? argv : argv.slice(0, separator);
  const out       = { skill: null, result: null, deleteResult: false, answers: [], commandArgs: separator === -1 ? [] : argv.slice(separator + 1) };
  for (let i = 0; i < own.length; i++) {
    if (own[i] === '--result')       out.result  = own[++i];
    else if (own[i] === '--delete-result') out.deleteResult = true;
    else if (own[i] === '--answers') out.answers = String(own[++i] || '').split(',').map(a => a.trim()).filter(Boolean);
    else if (!out.skill)             out.skill   = own[i];
    else return { error: `Unexpected argument: ${own[i]}` };
  }
  return out;
}

function parseAnswers(answers) {
  const split = answers.map(a => { const [word, tag] = a.split('@'); return { word: word.trim(), tag: tag ? tag.trim() : null }; });
  const bad   = split.find(a => !YES_RE.test(a.word) && !NO_RE.test(a.word));
  return bad ? { error: `Answers must be yes or no (optionally yes@<tag>), got "${bad.word}".` } : { decisions: split.map(a => ({ yes: YES_RE.test(a.word), tag: a.tag })) };
}

function usage(message) {
  process.stderr.write(`[evyasys:error] ${message}\nUsage: node run-skill-hook.js <skill> --result <file | -> [--delete-result] [--answers yes,no,...] [-- <command args>]\n`);
  return EXIT_USAGE;
}

function loadHook(skill) {
  const file = path.join(__dirname, '..', 'skills', `evyasys-${skill}`, 'hooks.js');
  return fs.existsSync(file) ? require(file) : null;
}

// The agent's output file lives in .evyasys/.cache, which must never be committed.
function keepCacheOutOfGit(resultFile) {
  const cacheDir = path.join(resolveRepoRoot(), '.evyasys', '.cache');
  const ignore   = path.join(cacheDir, '.gitignore');
  const inside   = path.relative(cacheDir, path.resolve(resultFile));
  if (inside.startsWith('..') || path.isAbsolute(inside) || fs.existsSync(ignore)) return;
  fs.writeFileSync(ignore, '*\n', 'utf8');
}

function buildContext({ agentResult, commandArgs, decisions }) {
  const tags = [];
  const ctx  = {
    agentResult,
    args: commandArgs,
    send: message => process.stdout.write(`${message}\n`),
    confirm: async (question) => {
      const index = tags.length;
      const tag   = tagOf(question);
      tags.push(tag);
      if (index >= decisions.length) throw new ConfirmationPending(index + 1, question, tags);
      const given = decisions[index];
      if (given.tag && given.tag !== tag) throw new AnswerMismatch(`answer ${index + 1} was given for a different question (${given.tag}, now ${tag}) — ask the user again`);
      return given.yes;
    },
    rejected: false,
    reject: message => { process.stdout.write(`${message}\n`); ctx.rejected = true; },
  };
  return ctx;
}

function reportPending(pending, decisions) {
  const given = decisions.map((d, i) => `${d.yes ? 'yes' : 'no'}@${pending.tags[i]}`);
  process.stdout.write(
    `[evyasys:confirm ${pending.index}] ${pending.question}\n` +
    `Nothing past this question has run. Ask the user, then run the same command again with ` +
    `--answers ${[...given, `<yes|no>@${pending.tags[pending.index - 1]}`].join(',')}\n`
  );
  return EXIT_PENDING;
}

// The hook has already run: a file another process holds must not turn a finished run into a failed one.
function removeResult(file) {
  try { fs.rmSync(file, { force: true }); } catch (err) { process.stderr.write(`[evyasys:warn] Could not delete ${file}: ${err.message}\n`); }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error)   return usage(args.error);
  if (!args.skill || !SKILL_NAME_RE.test(args.skill)) return usage('Give the skill name, e.g. build.');
  if (!args.result) return usage('--result <file> is required.');

  const root = args.skill === FROM_ANYWHERE ? projectRoot([process.cwd()]) : null;
  if (root) {
    process.env.EVYASYS_REPO_ROOT = root;
    if (args.result && args.result !== STDIN && !fs.existsSync(args.result)) args.result = path.resolve(root, args.result);
  }
  const hook = loadHook(args.skill);
  if (!hook) return usage(`No hook found for skill "${args.skill}".`);
  if (args.result !== STDIN && !fs.existsSync(args.result)) return usage(`Result file not found: ${args.result}`);

  const parsed = parseAnswers(args.answers);
  if (parsed.error) return usage(parsed.error);

  if (args.result !== STDIN) keepCacheOutOfGit(args.result);
  const agentResult = fs.readFileSync(args.result === STDIN ? 0 : args.result, 'utf8');
  const ctx = buildContext({ agentResult, commandArgs: args.commandArgs, decisions: parsed.decisions });
  let rerun = false;
  try {
    await hook(ctx);
    return ctx.rejected ? EXIT_REJECTED : 0;
  } catch (err) {
    rerun = err instanceof ConfirmationPending || err instanceof AnswerMismatch;
    if (err instanceof ConfirmationPending) return reportPending(err, parsed.decisions);
    if (err instanceof AnswerMismatch)      return usage(err.message);
    process.stderr.write(`[evyasys:error] ${args.skill} hook failed: ${err.message}\n`);
    return EXIT_FAILED;
  } finally {
    if (args.deleteResult && args.result !== STDIN && !rerun) removeResult(args.result);
  }
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; });
}

module.exports = { parseArgs, parseAnswers, buildContext, ConfirmationPending };
