/**
 * Reusable runtime package installer for Evyasys.
 *
 * Loads a package from the plugin folder or from ~/.evyasys/packages, installing it into the latter when it is in neither. Installing outside
 * the plugin folder means an update (a new version folder) does not download the packages again.
 *
 * Usage:
 *   const pdfkit = ensurePackage('pdfkit', msg => ctx.send(msg));
 *
 * @param {string}            name   npm package name
 * @param {function|null}     log    optional status callback (receives a string).
 *                                   Falls back to console.log if omitted.
 * @returns {*}  the loaded module
 * @throws  if installation fails
 */
const { execSync }      = require('child_process');
const fs                = require('fs');
const path              = require('path');
const os                = require('os');
const { createRequire } = require('module');

const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');

const sharedDir = () => path.join(os.homedir(), '.evyasys', 'packages');

// The folder is checked on disk, not with require.resolve: a failed resolve is remembered by Node, and the package installed a moment later
// would then not load in the same process.
const loaderFor = base => createRequire(path.join(base, 'index.js'));
const holding   = name => [PLUGIN_ROOT, sharedDir()].find(base => fs.existsSync(path.join(base, 'node_modules', name, 'package.json')));

const isInstalled = name => holding(name) !== undefined;

function ensurePackage(name, log) {
  const out = typeof log === 'function' ? log : (m) => console.log(`[evyasys] ${m}`);

  const base = holding(name);
  if (base) {
    // A half-installed package (a dependency is missing) falls through and is installed again.
    try { return loaderFor(base)(name); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  }

  // Package missing — attempt auto-install
  out(`📦 "${name}" is not installed. Installing automatically (takes ~10 s)...`);

  try {
    fs.mkdirSync(sharedDir(), { recursive: true });
    execSync(`npm install ${name} --save --prefix "${sharedDir()}"`, {
      cwd:     sharedDir(),
      stdio:   'pipe',       // capture output, don't pollute the terminal
      timeout: 90_000,       // 90 s max
    });
  } catch (installErr) {
    const hint = `npm install ${name} --prefix "${sharedDir()}"`;
    throw new Error(
      `Could not auto-install "${name}".\n` +
      `Please run manually:\n  ${hint}\n\n` +
      `npm error: ${(installErr.stderr || installErr.message || '').toString().slice(0, 400)}`
    );
  }

  // Re-require after install (module wasn't in cache before)
  try {
    const mod = loaderFor(sharedDir())(name);
    out(`✅ "${name}" installed successfully.`);
    return mod;
  } catch (e2) {
    throw new Error(
      `Installed "${name}" but still cannot load it.\n` +
      `Run the command again: a repaired package can only load in a new run.\n` +
      `Error: ${e2.message}`
    );
  }
}

module.exports = { ensurePackage, isInstalled, PLUGIN_ROOT };
