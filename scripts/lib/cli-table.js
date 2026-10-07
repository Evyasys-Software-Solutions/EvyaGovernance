/**
 * Box-drawing tables for terminal output — the CLI view that accompanies the Excel workbook.
 *
 * Width-aware (emoji and wide symbols count as two columns), truncates with an ellipsis instead
 * of wrapping, and shrinks the widest columns first when the table would exceed `maxWidth`.
 * Pure — no I/O, no logging.
 *
 * API:
 *   renderTable({ title?, columns, rows, footer?, maxWidth? }) → string
 *     columns: [{ key, label, align?: 'left'|'right'|'center', max?: number }]
 *     rows / footer: [{ [key]: value }]   (footer rows render below a separator, e.g. totals)
 *   displayWidth(text) → number of terminal columns
 */

const DEFAULT_MAX_WIDTH = 120;
const MIN_COLUMN_WIDTH  = 4;
const ELLIPSIS          = '…';

function isWide(codePoint) {
  return codePoint >= 0x1F300 || (codePoint >= 0x2600 && codePoint <= 0x27BF) || (codePoint >= 0x2B00 && codePoint <= 0x2BFF);
}

function displayWidth(text) {
  let width = 0;
  for (const ch of String(text)) {
    const cp = ch.codePointAt(0);
    if (cp === 0xFE0F || cp === 0x200D) continue;
    width += isWide(cp) ? 2 : 1;
  }
  return width;
}

function clean(value) {
  return String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
}

function truncate(text, width) {
  if (displayWidth(text) <= width) return text;
  let out = '';
  for (const ch of text) {
    if (displayWidth(out + ch) > width - 1) break;
    out += ch;
  }
  return `${out}${ELLIPSIS}`;
}

function pad(text, width, align) {
  const gap = Math.max(0, width - displayWidth(text));
  if (align === 'right')  return `${' '.repeat(gap)}${text}`;
  if (align === 'center') return `${' '.repeat(Math.floor(gap / 2))}${text}${' '.repeat(Math.ceil(gap / 2))}`;
  return `${text}${' '.repeat(gap)}`;
}

function naturalWidths(columns, rows) {
  return columns.map(c => {
    const widest = Math.max(displayWidth(clean(c.label)), ...rows.map(r => displayWidth(clean(r[c.key]))));
    return c.max ? Math.min(widest, c.max) : widest;
  });
}

// Total drawn width = sum(widths) + 3 per column (" │ ") + 1 border
function shrinkToFit(widths, maxWidth) {
  const out = [...widths];
  const overhead = out.length * 3 + 1;
  while (out.reduce((a, b) => a + b, 0) + overhead > maxWidth) {
    const widest = out.indexOf(Math.max(...out));
    if (out[widest] <= MIN_COLUMN_WIDTH) break;
    out[widest] -= 1;
  }
  return out;
}

function renderTable({ title, columns, rows, footer = [], maxWidth = DEFAULT_MAX_WIDTH }) {
  const all    = [...rows, ...footer];
  const widths = shrinkToFit(naturalWidths(columns, all), maxWidth);
  const line   = (left, mid, right) => `${left}${widths.map(w => '─'.repeat(w + 2)).join(mid)}${right}`;
  const render = (row) => `│ ${columns.map((c, i) => pad(truncate(clean(row[c.key]), widths[i]), widths[i], c.align)).join(' │ ')} │`;
  const header = `│ ${columns.map((c, i) => pad(truncate(clean(c.label), widths[i]), widths[i], 'center')).join(' │ ')} │`;

  return [
    ...(title ? [title] : []),
    line('┌', '┬', '┐'), header, line('├', '┼', '┤'),
    ...(rows.length > 0 ? rows.map(render) : [`│ ${pad('(none)', widths.reduce((a, b) => a + b, 0) + (columns.length - 1) * 3, 'left')} │`]),
    ...(footer.length > 0 ? [line('├', '┼', '┤'), ...footer.map(render)] : []),
    line('└', '┴', '┘'),
  ].join('\n');
}

module.exports = { renderTable, displayWidth };
