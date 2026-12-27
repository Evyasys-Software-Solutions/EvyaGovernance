const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { execFileSync } = require('child_process');
const { staleVersions, removeVersions } = require('../scripts/lib/plugin-cache');

const ROOT     = path.join(__dirname, '..');
const read     = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const commands = fs.readdirSync(path.join(ROOT, 'commands')).filter(f => f.endsWith('.md'));
const fallbackOf = file => read(`commands/${file}`).match(/^node -e "(.*)"\r?$/m)[1];

function markdown(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) markdown(rel, out); else if (e.name.endsWith('.md')) out.push(rel);
  }
  return out;
}

function fakeCache(t, { record = true } = {}) {
  const home    = fs.mkdtempSync(path.join(os.tmpdir(), 'evya plugin '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const plugins = path.join(home, 'plugins');
  const plugin  = path.join(plugins, 'cache', 'EvyaGovernance', 'evyasys');
  const version = v => { const dir = path.join(plugin, v); fs.mkdirSync(path.join(dir, '.ai'), { recursive: true }); return dir; };
  const dirs    = { old: version('4.3.0'), current: version('4.4.1'), newer: version('4.5.0') };
  const write   = entries => fs.writeFileSync(path.join(plugins, 'installed_plugins.json'), JSON.stringify({ plugins: { 'evyasys@EvyaGovernance': entries } }));
  if (record) write([{ scope: 'user', installPath: dirs.current }]);
  return { home, plugins, plugin, dirs, write };
}

test('no prompt searches the disk for the plugin', () => {
  const searches = /find [^\n]*\.claude|Get-ChildItem [^\n]*\.claude/;
  const bad = ['commands', '.ai', 'skills', 'agents'].flatMap(d => markdown(d)).filter(f => searches.test(read(f)));
  assert.deepEqual(bad, []);
});

test('every command takes the loaded plugin folder and shares one fallback', () => {
  for (const file of commands) {
    assert.ok(read(`commands/${file}`).includes('**Plugin folder:** `${CLAUDE_PLUGIN_ROOT}`'), file);
    assert.equal(fallbackOf(file), fallbackOf(commands[0]), file);
  }
});

test('the fallback follows the install record, never the folder order', (t) => {
  const { home, plugins, dirs, write } = fakeCache(t);
  const run = () => execFileSync(process.execPath, ['-e', fallbackOf('Build.md')], {
    cwd: home, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_PLUGIN_CACHE_DIR: plugins },
  }).trim();
  const slashed = dir => dir.split(path.sep).join('/');

  assert.equal(run(), slashed(dirs.current));
  write([{ scope: 'user', installPath: dirs.current }, { scope: 'project', projectPath: fs.realpathSync(home), installPath: dirs.old }]);
  assert.equal(run(), slashed(process.platform === 'darwin' ? dirs.current : dirs.old));
  write([{ scope: 'user', installPath: path.join(home, 'gone') }]);
  assert.equal(run(), 'PLUGIN_NOT_FOUND');
  fs.writeFileSync(path.join(plugins, 'installed_plugins.json'), '{broken');
  assert.equal(run(), 'PLUGIN_NOT_FOUND');
});

test('only older versions that nothing has installed are removed', (t) => {
  const { dirs, write } = fakeCache(t);
  assert.deepEqual(staleVersions(dirs.current), [dirs.old]);
  write([{ installPath: dirs.current }, { installPath: dirs.old }]);
  assert.deepEqual(staleVersions(dirs.current), []);
  write([{ installPath: dirs.current }]);
  assert.deepEqual(removeVersions(staleVersions(dirs.current)), { removed: ['4.3.0'], kept: [] });
  assert.ok(!fs.existsSync(dirs.old));
  assert.ok(fs.existsSync(dirs.current) && fs.existsSync(dirs.newer));
});

test('nothing is removed without a trustworthy install record', (t) => {
  const { dirs, write } = fakeCache(t, { record: false });
  assert.deepEqual(staleVersions(dirs.current), []);
  write([{ installPath: dirs.newer }]);
  assert.deepEqual(staleVersions(dirs.current), []);
  assert.deepEqual(staleVersions(ROOT), []);
});

test('a package already in the shared folder is used without installing', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'evya home '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const pkg = path.join(home, '.evyasys', 'packages', 'node_modules', 'evya-fake-package');
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'index.js'), "module.exports = 'shared';");
  fs.writeFileSync(path.join(pkg, 'package.json'), '{"name":"evya-fake-package"}');
  const code = `console.log(require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'ensure-package.js'))}).ensurePackage('evya-fake-package'))`;
  const out = execFileSync(process.execPath, ['-e', code], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
  assert.equal(out.trim(), 'shared');
});

// npm is stubbed: it writes the package the way an install would, so the real resolver behaviour is what is tested.
function installHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'evya install '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const modules = path.join(home, '.evyasys', 'packages', 'node_modules');
  fs.mkdirSync(modules, { recursive: true });
  return { home, modules };
}

function installRun({ home, modules }, names) {
  const code = `
    const fs = require('fs'), path = require('path'), child = require('child_process');
    child.execSync = command => {
      const name = command.split(' ')[2], dir = path.join(${JSON.stringify(modules)}, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, main: 'main.js' }));
      fs.writeFileSync(path.join(dir, 'main.js'), 'module.exports = ' + JSON.stringify(name) + ';');
      fs.mkdirSync(path.join(dir, '..', name + '-dep'), { recursive: true });
      fs.writeFileSync(path.join(dir, '..', name + '-dep', 'index.js'), 'module.exports = 1;');
    };
    const { ensurePackage } = require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'ensure-package.js'))});
    setImmediate(() => console.log(${JSON.stringify(names)}.map(n => ensurePackage(n, () => {})).join()));
  `;
  return execFileSync(process.execPath, ['-e', code], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } }).trim();
}

test('a package installed by this process loads at once, also when others are already there', (t) => {
  assert.equal(installRun(installHome(t), ['evya-first', 'evya-second', 'evya-third']), 'evya-first,evya-second,evya-third');
});

test('a half-installed package is installed again and loads by the next run at the latest', (t) => {
  const where  = installHome(t);
  const broken = path.join(where.modules, 'evya-broken');
  fs.mkdirSync(broken);
  fs.writeFileSync(path.join(broken, 'package.json'), '{"name":"evya-broken","main":"main.js"}');
  fs.writeFileSync(path.join(broken, 'main.js'), "module.exports = require('evya-broken-dep');");
  try { installRun(where, ['evya-broken']); } catch (err) { assert.match(String(err.stderr), /Run the command again/); }
  assert.ok(fs.existsSync(path.join(where.modules, 'evya-broken-dep')), 'reinstalled');
  assert.equal(installRun(where, ['evya-broken']), 'evya-broken');
});

test('a version a session still marks as in use, or an incomplete record, is never offered', (t) => {
  const { dirs, write } = fakeCache(t);
  fs.mkdirSync(path.join(dirs.old, '.in_use'));
  assert.deepEqual(staleVersions(dirs.current), [dirs.old], 'an empty marker folder does not hold it');
  fs.writeFileSync(path.join(dirs.old, '.in_use', '1234'), '');
  assert.deepEqual(staleVersions(dirs.current), []);
  fs.rmSync(path.join(dirs.old, '.in_use'), { recursive: true });
  write([{ installPath: dirs.current }, { scope: 'project' }]);
  assert.deepEqual(staleVersions(dirs.current), []);
});

test('the fallback takes the closest project install and ignores a record without a folder', (t) => {
  const { home, plugins, dirs, write } = fakeCache(t);
  const nested = path.join(fs.realpathSync(home), 'repo', 'sub');
  fs.mkdirSync(nested, { recursive: true });
  const run = () => execFileSync(process.execPath, ['-e', fallbackOf('Build.md')], { cwd: nested, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_PLUGIN_CACHE_DIR: plugins } }).trim();
  write([{ scope: 'project', projectPath: path.dirname(nested), installPath: dirs.old }, { scope: 'project', projectPath: nested, installPath: dirs.newer }]);
  if (process.platform !== 'darwin') assert.equal(run(), dirs.newer.split(path.sep).join('/'));
  write([{ scope: 'project' }, { scope: 'user', installPath: dirs.current }]);
  assert.equal(run(), dirs.current.split(path.sep).join('/'));
});
