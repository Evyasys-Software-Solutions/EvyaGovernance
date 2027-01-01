const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

const { ensurePackage, isInstalled } = require('../scripts/lib/ensure-package');
const { generate } = require('../scripts/lib/pdf-generator');
const { describe } = require('../scripts/lib/qa-release');

const skip  = !isInstalled('pdfkit') && 'pdfkit not installed';
const WHITE = '#ffffff';
const FONTS = {
  'IBMPlexSans-Regular.woff': 'IBMPlexSans-Regular',
  'IBMPlexSans-Bold.woff':    'IBMPlexSans-Bold',
  'IBMPlexSans-Italic.woff':  'IBMPlexSans-Italic',
};

const STORY   = n => ({ id: `EVYA-${n}`, title: `Story ${n}`, summary: 'A short summary.', changelog: ['One change'], testOutcome: 'All passed', storyPoints: 2 });
const release = (extra = {}) => ({
  releaseName: 'Winter Drop',
  version:     '2.0',
  releaseDate: '2026-01-15',
  storyIds:    ['EVYA-1'],
  epicGroups:  [{ epicId: 'EP-001', epicTitle: 'Release notes', stories: [STORY(1)] }],
  ...extra,
});

// The smallest TrueType font pdfkit can lay out and embed. It is built here so no font file is committed;
// pdfkit reads the content, not the .woff extension. With `brokenChar` that one letter gets a glyph whose data
// lies outside the font, so the file only fails when the letter is used.
function tinyFont(postscriptName, { brokenChar } = {}) {
  const table = (size, fill) => { const b = Buffer.alloc(size); fill(b); return b; };
  const square = table(36, b => {
    b.writeInt16BE(1, 0); b.writeInt16BE(500, 6); b.writeInt16BE(700, 8); b.writeUInt16BE(3, 10);
    b.fill(1, 14, 18);
    [0, 500, 0, -500, 0, 0, 700, 0].forEach((v, i) => b.writeInt16BE(v, 18 + i * 2));
  });
  const label  = Buffer.from(postscriptName, 'utf16le').swap16();
  const code   = brokenChar && brokenChar.charCodeAt(0);
  // cmap format 4: brokenChar → glyph 2 (when given), then the required closing segment.
  const cmap   = brokenChar
    ? [0, 1, 3, 1, 0, 12, 4, 32, 0, 4, 4, 1, 0, code, 0xffff, 0, code, 0xffff, (2 - code) & 0xffff, 1, 0, 0]
    : [0, 1, 3, 1, 0, 12, 4, 24, 0, 2, 2, 0, 0, 0xffff, 0, 0xffff, 1, 0];
  const glyphs = brokenChar ? 3 : 2;
  const tables = {
    cmap: table(cmap.length * 2, b => cmap.forEach((v, i) => b.writeUInt16BE(v, i * 2))),
    glyf: Buffer.concat([square, square]),
    head: table(54, b => { b.writeUInt32BE(0x00010000, 0); b.writeUInt32BE(0x5f0f3cf5, 12); b.writeUInt16BE(1000, 18); b.writeInt16BE(500, 40); b.writeInt16BE(700, 42); }),
    hhea: table(36, b => { b.writeUInt32BE(0x00010000, 0); b.writeInt16BE(800, 4); b.writeInt16BE(-200, 6); b.writeUInt16BE(500, 10); b.writeUInt16BE(2, 34); }),
    hmtx: table(8 + (glyphs - 2) * 2, b => { b.writeUInt16BE(500, 0); b.writeUInt16BE(500, 4); }),
    loca: table((glyphs + 1) * 2, b => (brokenChar ? [0, 18, 0xfff0, 0xfff8] : [0, 18, 36]).forEach((v, i) => b.writeUInt16BE(v, i * 2))),
    maxp: table(32, b => { b.writeUInt32BE(0x00010000, 0); b.writeUInt16BE(glyphs, 4); b.writeUInt16BE(4, 6); b.writeUInt16BE(1, 8); b.writeUInt16BE(1, 14); }),
    name: Buffer.concat([table(18, b => [0, 1, 18, 3, 1, 0x409, 6, label.length, 0].forEach((v, i) => b.writeUInt16BE(v, i * 2))), label]),
    post: table(32, b => b.writeUInt32BE(0x00030000, 0)),
  };
  const tags   = Object.keys(tables);
  const header = Buffer.alloc(12 + tags.length * 16);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(tags.length, 4);
  const bodies = [];
  let offset = header.length;
  tags.forEach((tag, i) => {
    const at   = 12 + i * 16;
    const body = Buffer.alloc(Math.ceil(tables[tag].length / 4) * 4);
    tables[tag].copy(body);
    header.write(tag, at, 'latin1');
    header.writeUInt32BE(offset, at + 8);
    header.writeUInt32BE(tables[tag].length, at + 12);
    bodies.push(body);
    offset += body.length;
  });
  return Buffer.concat([header, ...bodies]);
}

const validFonts = () => Object.fromEntries(Object.entries(FONTS).map(([file, name]) => [file, tinyFont(name)]));

/** Generates into a temp project and records every colour set and every line of text drawn. */
async function render(data, { releaseNotes = {}, fonts = {} } = {}) {
  const proto    = ensurePackage('pdfkit').prototype;
  const root     = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-pdf-'));
  const original = { fillColor: proto.fillColor, _line: proto._line, _fragment: proto._fragment };
  const warn     = console.warn;
  const colors   = [];
  const lines    = [];
  const warnings = [];
  const joined   = [];
  try {
    for (const [file, content] of Object.entries(fonts)) {
      const dir = path.join(root, '.evyasys', 'release-fonts');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, file), content);
    }
    proto.fillColor = function (color, ...rest) {
      colors.push(color);
      return original.fillColor.call(this, color, ...rest);
    };
    proto._line = function (text, ...rest) {
      // Footer texts are drawn with the bottom margin lifted to 0, so the normal 36pt is used for them.
      const limit = this.page.height - (this.page.margins.bottom || 36);
      lines.push({ text: String(text).trim(), color: this._fillColor?.[0], page: this.page, x: this.x, y: this.y, below: this.y > limit });
      return original._line.call(this, text, ...rest);
    };
    // A glyph count below the character count means letters were joined, and a joined pair is copied out wrongly.
    proto._fragment = function (text, ...rest) {
      const font = this._font;
      if (!font.counted) {
        const encode = font.encode;
        font.counted = true;
        font.encode = function (word, features) {
          const out = encode.call(this, word, features);
          if (out[0].length < [...word].length) joined.push(word);
          return out;
        };
      }
      return original._fragment.call(this, text, ...rest);
    };
    console.warn = message => warnings.push(message);

    const file = await generate({ repoRoot: root, project: { name: 'Acme Co' }, releaseNotes }, data);
    const pdf  = fs.readFileSync(file, 'latin1');
    return { pdf, pages: (pdf.match(/\/Type \/Page(?!s)/g) || []).length, colors, lines, warnings, joined };
  } finally {
    Object.assign(proto, original);
    console.warn = warn;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const isFooter = line => /^(Prepared by Evyasys|Page \d+ of \d+|Generated by Evyasys)/.test(line.text);

// The tiny project fonts use the same PostScript names; only the shipped ones draw real glyphs, so they embed far more.
const isShipped = pdf => /IBMPlexSans/.test(pdf) && pdf.length > 15000;

test('AC1 every colour is a solid hex value and the texts on the bands are white', { skip }, async () => {
  const { colors, lines } = await render(release());

  assert.ok(colors.length > 0);
  assert.deepEqual(colors.filter(c => typeof c !== 'string' || !c.startsWith('#')), []);
  for (const text of ['Acme Co', 'Winter Drop', 'Version 2.0', '2026-01-15', 'Generated by Evyasys · EvyaGovernance', 'Evyasys · Release Notes', '1. Executive Summary']) {
    const drawn = lines.filter(l => l.text === text);
    assert.ok(drawn.length > 0, `not drawn: ${text}`);
    assert.equal(drawn[0].color, WHITE, text);
  }
  assert.deepEqual(lines.filter(l => l.text === 'Evyasys · Release Notes' && l.color !== WHITE), []);
});

test('AC2 one epic, one short story and no known issues is exactly 6 pages with the footer band on page 1', { skip }, async () => {
  const { pages, lines } = await render(release());
  const band = lines.filter(l => l.text === 'Generated by Evyasys · EvyaGovernance');

  assert.equal(pages, 6);
  assert.equal(band.length, 1);
  // Not lines[0]: the font probe draws first. Not assert.equal: a diff of two page objects exhausts memory.
  assert.ok(band[0].page === lines.find(l => l.text === 'Winter Drop').page);
});

test('AC3 all three project fonts are embedded and Helvetica is not used', { skip }, async () => {
  const { pdf, warnings } = await render(release(), { fonts: validFonts() });

  for (const name of Object.values(FONTS)) assert.match(pdf, new RegExp(`\\+${name}(?![\\w-])`));
  assert.doesNotMatch(pdf, /\/BaseFont\s*\/Helvetica/);
  assert.deepEqual(warnings, []);
});

test('AC4 without project fonts the shipped IBM Plex Sans is used', { skip }, async () => {
  const { pdf, pages } = await render(release());

  assert.equal(pages, 6);
  assert.ok(isShipped(pdf));
  assert.doesNotMatch(pdf, /Helvetica/);
});

test('AC4 with only some of the project fonts the shipped font is used', { skip }, async () => {
  const fonts = validFonts();
  delete fonts['IBMPlexSans-Italic.woff'];
  const { pdf, pages } = await render(release(), { fonts });

  assert.equal(pages, 6);
  assert.ok(isShipped(pdf));
  assert.doesNotMatch(pdf, /Helvetica/);
});

test('AC5 three damaged font files still produce the document in the shipped font', { skip }, async () => {
  const fonts = Object.fromEntries(Object.keys(FONTS).map(file => [file, 'not a font']));
  const { pdf, pages, warnings } = await render(release(), { fonts });

  assert.equal(pages, 6);
  assert.ok(isShipped(pdf));
  assert.doesNotMatch(pdf, /Helvetica/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Project fonts not usable/);
});

test('AC5 one damaged font file puts the whole document in the shipped font', { skip }, async () => {
  const fonts = { ...validFonts(), 'IBMPlexSans-Italic.woff': 'not a font' };
  const { pdf, pages, warnings } = await render(release(), { fonts });

  assert.equal(pages, 6);
  assert.ok(isShipped(pdf));
  assert.doesNotMatch(pdf, /Helvetica/);
  assert.equal(warnings.length, 1);
});

test('AC5 a font file cut short puts the whole document in the shipped font', { skip }, async () => {
  const fonts = validFonts();
  fonts['IBMPlexSans-Bold.woff'] = fonts['IBMPlexSans-Bold.woff'].subarray(0, 120);
  const { pdf, pages, warnings } = await render(release(), { fonts });

  assert.equal(pages, 6);
  assert.ok(isShipped(pdf));
  assert.doesNotMatch(pdf, /Helvetica/);
  assert.equal(warnings.length, 1);
});

test('AC5 a font damaged in a letter only the release uses puts the whole document in the shipped font', { skip }, async () => {
  const fonts = { ...validFonts(), 'IBMPlexSans-Regular.woff': tinyFont('IBMPlexSans-Regular', { brokenChar: 'é' }) };
  const { pdf, pages, warnings } = await render(release({ executiveSummary: 'Café release.' }), { fonts });

  assert.equal(pages, 6);
  assert.ok(isShipped(pdf));
  assert.doesNotMatch(pdf, /Helvetica/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Project fonts drawing with them failed/);
});

// The copied library sits outside the repo, so it finds pdfkit only in the shared packages folder; without it the
// test would install a package into the home folder.
const skipCopy = skip || (!fs.existsSync(path.join(os.homedir(), '.evyasys', 'packages', 'node_modules', 'pdfkit')) && 'pdfkit not in the shared packages folder');

test('Helvetica is the last resort when the shipped fonts are not there either', { skip: skipCopy }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-nofonts-'));
  try {
    fs.cpSync(path.join(__dirname, '..', 'scripts', 'lib'), path.join(root, 'scripts', 'lib'), { recursive: true });
    const isolated = require(path.join(root, 'scripts', 'lib', 'pdf-generator'));
    const file = await isolated.generate({ repoRoot: root, project: { name: 'Acme Co' }, releaseNotes: {} }, release());
    assert.match(fs.readFileSync(file, 'latin1'), /\/BaseFont\s*\/Helvetica/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AC6 a company name too long for one footer line is cut to one line and adds no page', { skip }, async () => {
  const companyName = 'Very Long Company Name '.repeat(12).trim();
  const { pages, lines } = await render(release(), { releaseNotes: { companyName } });
  const footers = lines.filter(l => l.text.startsWith('Prepared by Evyasys'));

  assert.equal(pages, 6);
  assert.equal(footers.length, 5);
  for (const footer of footers) assert.ok(footer.text.endsWith('…'), footer.text);
  assert.equal(new Set(footers.map(f => f.page)).size, 5);
});

test('AC2 regression: long content runs over several pages and only footer texts are below the bottom margin', { skip }, async () => {
  const stories = Array.from({ length: 30 }, (_, i) => STORY(i + 1));
  const { pages, lines } = await render(release({
    storyIds:    stories.map(s => s.id),
    epicGroups:  [{ epicId: 'EP-001', epicTitle: 'Release notes', stories }],
    knownIssues: Array.from({ length: 120 }, (_, i) => `Known issue number ${i + 1}`),
  }));

  assert.ok(pages > 10, `only ${pages} pages`);
  assert.ok(lines.some(l => l.below && isFooter(l)));
  assert.deepEqual(lines.filter(l => l.below && !isFooter(l)).map(l => l.text), []);
  assert.ok(lines.some(l => l.text === '• Known issue number 120'));
});

/** Generates into a temp project and hands back where the file went and where describe() said it would go. */
async function written(data) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-name-'));
  const cfg  = { repoRoot: root, project: { name: 'Acme Co' }, releaseNotes: {} };
  try {
    const file = await generate(cfg, data);
    return { file, said: describe(cfg, data), output: path.join(root, '.evyasys', 'releases') };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('a release date that is not a date never reaches the file name', { skip }, async () => {
  const today = new Date().toISOString().split('T')[0];
  for (const releaseDate of ['/../../../escaped', '2026-01-15/../../x', 20260115, undefined]) {
    const { file, said, output } = await written(release({ releaseDate }));

    assert.equal(file, path.join(output, `Winter_Drop_${today}.pdf`), String(releaseDate));
    assert.equal(said.pdfPath, file);
    assert.equal(said.mdPath, path.join(output, `Winter_Drop_${today}.md`));
    assert.equal(said.date, today);
  }
});

test('the cover shows the same date as the file name', { skip }, async () => {
  const { lines } = await render(release({ releaseDate: '/../../../escaped' }));

  assert.ok(!lines.some(l => l.text.includes('escaped')));
  assert.ok(lines.some(l => l.text === new Date().toISOString().split('T')[0]));
});

test('without a release name the reported path is the file that is written', { skip }, async () => {
  const { file, said } = await written(release({ releaseName: undefined }));

  assert.equal(said.pdfPath, file);
});

const coverCompany = (lines, first) => {
  const title = lines.find(l => l.text === 'Winter Drop');
  const at    = lines.findIndex(l => l.page === title.page && l.text.startsWith(first));
  return { title, company: lines.slice(at, lines.indexOf(title)) };
};

test('a long company name is shown in full on the cover, above the release name', { skip }, async () => {
  const companyName = 'The Extraordinarily Long Named International Holding Company of Consolidated Software Services and Partners Private Limited';
  const { lines } = await render(release(), { releaseNotes: { companyName } });
  const { title, company } = coverCompany(lines, 'The Extraordinarily');

  assert.equal(company.map(l => l.text).join(' '), companyName);
  assert.ok(company.every(l => l.y < title.y - 30), 'the name reaches into the title');
});

test('a long company name does not print over the logo', { skip }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evya-logo-'));
  const logo = path.join(root, 'logo.png');
  fs.writeFileSync(logo, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  try {
    const companyName = 'Very Long Company Name '.repeat(30).trim();
    const { lines } = await render(release(), { releaseNotes: { companyName, logoPath: logo } });
    const { company } = coverCompany(lines, 'Very Long');

    assert.ok(company.every(l => l.x >= 50 + 72), 'the name starts over the logo');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an extremely long company name stops after three lines on the cover', { skip }, async () => {
  const { lines } = await render(release(), { releaseNotes: { companyName: 'Very Long Company Name '.repeat(30).trim() } });
  const { title, company } = coverCompany(lines, 'Very Long');

  assert.equal(company.length, 3);
  assert.ok(company[2].text.endsWith('…'), company[2].text);
  assert.ok(company.every(l => l.y < title.y - 30));
});

test('no letters are joined, so every word can be searched and copied', { skip }, async () => {
  const { joined } = await render(release({ executiveSummary: 'The notification files are verified in the first flow.' }));

  assert.deepEqual(joined, []);
});

test('the release is drawn in black unless a brand colour is set', { skip }, async () => {
  const plain = await render(release());
  const own   = await render(release(), { releaseNotes: { brandColor: '#aa0000' } });

  assert.ok(plain.colors.includes('#000000'));
  assert.ok(!plain.colors.includes('#0078d4'));
  assert.ok(own.colors.includes('#aa0000'));
  assert.ok(!own.colors.includes('#000000'));
});

test('the cover footer links to evyasys.com without showing the address', { skip }, async () => {
  const { pdf, lines } = await render(release());

  assert.ok(!lines.some(l => l.text.includes('evyasys.com')));
  assert.match(pdf, /\/URI \(https:\/\/evyasys\.com\/\)/);
});
