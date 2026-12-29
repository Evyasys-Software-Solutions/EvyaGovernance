/**
 * Takes passwords and keys out of a piece of code before it is copied for a specialist. Pure — no I/O, no logging.
 *
 * It goes by patterns: known key formats, a login in an address or for curl, and a value that stands with a name such as password, secret or
 * token — quoted or not, on the same line or the next. A plain sentence (`password: 'Password needs 8 characters'`) stays, so a phrase of plain
 * words used as a password does as well. A value without such a name beside it (`login('admin', 'x')`) is not recognised.
 *
 * API:
 *   hideValues(text) → the same lines, each hidden value as ***
 */
const { SECRET_PATTERNS } = require('./docs-guard');

const HIDDEN     = '***';
const KNOWN      = SECRET_PATTERNS.map(pattern => new RegExp(pattern.source, 'g'));
const WORDS      = 'passw(?:or)?d|passphrase|pwd|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|account[_-]?key|credential|connection[_-]?string';
const NAME_RE    = new RegExp(`(?:${WORDS})[\\w-]*|\\bidentified\\s+by\\b`, 'gi');
const URL_LOGIN  = /:\/\/[^\s:@/'"]*:[^\s@/'"]+@/g;
const USER_LOGIN = /(\s(?:-u|--user|--proxy-user)[\s=]*["']?[^\s:"']+:)(?!\d+(?:\s|$))[^\s"']+/g;
const KEY_BODY   = /^[+\- ]?\s*[A-Za-z0-9+/=]{40,}\s*$/;
const LITERAL    = /(["'`])((?:\\.|(?!\1).)+)\1/g;
/** What stands between a name and its value: `password: `, `"password" = `, `password('`, `PASSWORD '`, `password: string = `. */
const LEADS_TO   = /^["'\]]*\??\s*(?:[:=(]|=>|\|\||["'`])/;
const PLAIN      = /^(["'\]]*\s*(?::=|=>|[:=])\s*|\s+)([^\s"'`;,(){}[\]<>$]+)(?=$|[\s"'`;,)}\]&])/;
const OPEN_END   = /^["'\]]*\s*(?:[:=(]|\\)?\s*(?:\\)?$/;
const SENTENCE   = /^\p{L}+(?:[ ,'’-]+[\p{L}\d]+){2,}[.!?…]*$/u;
const ABOUT_IT   = new RegExp(`^\\p{L}+(?: \\p{L}+)* (?:${WORDS})s?[.!?…:]*$|^(?:${WORDS})(?: \\p{L}+)+[.!?…:]*$`, 'iu');

const isMessage = value => (SENTENCE.test(value) || ABOUT_IT.test(value)) && !/=/.test(value);
const literals  = text => text.replace(LITERAL, (whole, mark, value) => (isMessage(value) ? whole : `${mark}${HIDDEN}${mark}`));

/** `DB_PASSWORD=abc` is a value, `password = readPassword` is code: without quotes only a digit, or a shell-like `NAME=value`, tells them apart. */
function isValue(name, between, value) {
  if (value.startsWith('-') || /^(?:null|true|false|undefined|none|nil)$/i.test(value)) return false;
  if (/^\d+$/.test(value)) return new RegExp(`(?:${WORDS})$`, 'i').test(name) && between.trim() !== '';
  const isShell = between === '=' && (name === name.toUpperCase() || !/^[A-Za-z_][\w.]*$/.test(value));
  return isShell || (/\d/.test(value) && /\p{L}/u.test(value) && !/^[A-Za-z_]\w*\.[\w.]+$/.test(value)) || /[!@#%^~]/.test(value);
}

function afterName(name, tail) {
  // The quote that closes a name (`"password": …`) does not open a value.
  const [closing] = tail.match(/^["'`\]]*(?=\s*[:=])/) || [''];
  const rest  = tail.slice(closing.length);
  const plain = rest.match(PLAIN);
  if (plain && isValue(name, plain[1], plain[2])) return `${closing}${plain[1]}${HIDDEN}${rest.slice(plain[0].length)}`;
  return LEADS_TO.test(rest) ? `${closing}${literals(rest)}` : tail;
}

function hideLine(line) {
  if (KEY_BODY.test(line)) return HIDDEN;
  const known = KNOWN.reduce((text, pattern) => text.replace(pattern, HIDDEN), line).replace(URL_LOGIN, `://${HIDDEN}@`).replace(USER_LOGIN, `$1${HIDDEN}`);
  // From the last name to the first, so what was hidden behind one name is not looked at as the text before another.
  return [...known.matchAll(NAME_RE)].reverse().reduce((text, m) => {
    const end = m.index + m[0].length;
    return `${text.slice(0, end)}${afterName(m[0], text.slice(end))}`;
  }, known);
}

/** The name ends the line, so the value stands on the next one. */
function isOpen(line) {
  const last = [...line.matchAll(NAME_RE)].pop();
  if (!last) return false;
  const rest = line.slice(last.index + last[0].length);
  return rest.trim() !== '' && OPEN_END.test(rest);
}

function hideNext(line) {
  const shown = literals(line);
  return shown !== line ? shown : line.replace(/^([+\- ]?\s*)([^\s"'`;,(){}]+)([;,]?\s*)$/, (whole, before, value, after) => (isValue('', '', value) ? `${before}${HIDDEN}${after}` : whole));
}

function hideValues(text) {
  let open = false;
  return text.split('\n').map((line) => {
    const shown = open ? hideNext(hideLine(line)) : hideLine(line);
    // In a difference the old value is followed by the new one.
    open = isOpen(line) || (open && line.startsWith('-'));
    return shown;
  }).join('\n');
}

module.exports = { hideValues };
