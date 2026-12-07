// Draws the guides' charts: content/blog/charts/<id>.json holds a chart's
// figures and labels, and each language gets its own SVG in
// client/public/guide-charts/<id>.<lang>.svg, which the guide's Markdown shows
// as a self-hosted image. The image carries its own surface in the site's light
// and dark colours (prefers-color-scheme: Chromium follows the page's colour
// scheme, WebKit the system's), and one aspect ratio (3:2), which the article
// CSS reserves before the image loads.
//   node scripts/guide-charts.js          writes every chart
//   node scripts/guide-charts.js --check  fails when a committed chart differs from its data
const fs = require('node:fs');
const path = require('node:path');

const CHARTS = path.join(__dirname, '../../content/blog/charts');
const OUTPUT = path.join(__dirname, '../../client/public/guide-charts');
const LANGS = ['en', 'fr'];
const WIDTH = 480;
const HEIGHT = 320;
const PAD = 16;
const FONT = 14;
const SMALL = 12;
const MAX_ROWS = 8;
const MAX_COLUMNS = 14;
const MAX_LABEL = 190;

// Light and dark steps of the site's themes (index.css): the card surface, the
// two text inks, the hairlines and the accent blue for the one series. The
// blues pass the dataviz checks on their surfaces (#2563eb on #ffffff,
// #338ced on #111726).
const STYLE = 'text{font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-size:' + FONT + 'px}' +
    '.s{fill:#ffffff}.t{fill:#18212f}.m{fill:#5b6577}.g{stroke:#e3e9f1}.a{stroke:#c3ccd9}.b{fill:#2563eb}.n{font-variant-numeric:tabular-nums}' +
    '@media (prefers-color-scheme: dark){.s{fill:#111726}.t{fill:#e8edf6}.m{fill:#9aa6b8}.g{stroke:#232c40}.a{stroke:#3a465e}.b{fill:#338ced}}';

// Rough advance widths, in ems, of a system sans: enough to keep labels inside their column.
function textWidth(text, size = FONT) {
    let ems = 0;
    for (const char of String(text)) {
        if (/[il.,:;'’|!\s]/.test(char)) ems += 0.3;
        else if (/[mwMW]/.test(char)) ems += 0.88;
        else if (/[A-Z]/.test(char)) ems += 0.68;
        else if (/[0-9]/.test(char)) ems += 0.6;
        else ems += 0.55;
    }
    // Sized for the widest common system sans (DejaVu Sans on Linux), so no figure touches another anywhere.
    return ems * size * 1.08;
}

const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const round = value => Math.round(value * 10) / 10;
// Counts as whole numbers; a share (format percent, a value from 0 to 1) with one decimal, and its
// axis ticks with as many decimals as their step needs (none for 20%, one for 2.5%).
function number(value, lang, format, digits = 1) {
    return new Intl.NumberFormat(lang === 'fr' ? 'fr-CA' : 'en-CA', format === 'percent'
        ? { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits } : {}).format(value);
}
const unitOf = (spec, lang) => (spec.unit ? '\u00a0' + spec.unit[lang] : '');

function label(row, lang) {
    const text = row.label && row.label[lang];
    if (typeof text !== 'string' || !text.trim()) throw new Error('A chart row needs a label in ' + lang);
    return text;
}

// A label on one line, or on two split at the space that balances them best, within MAX_LABEL.
function lines(text, where) {
    if (textWidth(text) <= MAX_LABEL) return [text];
    let best = null;
    for (let at = text.indexOf(' '); at > 0; at = text.indexOf(' ', at + 1)) {
        const pair = [text.slice(0, at), text.slice(at + 1)];
        const width = Math.max(...pair.map(part => textWidth(part)));
        if (!best || width < best.width) best = { pair, width };
    }
    if (!best || best.width > MAX_LABEL) throw new Error(where + ': the label "' + text + '" does not fit on two lines');
    return best.pair;
}

// A bar of the given length that grows right from x, square at its baseline and rounded at its end.
function bar(x, y, length, thickness) {
    const r = Math.min(4, length, thickness / 2);
    if (length <= 0) return '';
    const end = x + length;
    return '<path class="b" d="M' + round(x) + ' ' + round(y) + 'H' + round(end - r) + 'Q' + round(end) + ' ' + round(y) + ' ' + round(end) + ' ' + round(y + r) +
        'V' + round(y + thickness - r) + 'Q' + round(end) + ' ' + round(y + thickness) + ' ' + round(end - r) + ' ' + round(y + thickness) + 'H' + round(x) + 'Z"/>';
}

// A column of the given height that grows up from the baseline, rounded at its top.
function column(x, base, height, thickness) {
    const r = Math.min(4, height, thickness / 2);
    if (height <= 0) return '';
    const top = base - height;
    return '<path class="b" d="M' + round(x) + ' ' + round(base) + 'V' + round(top + r) + 'Q' + round(x) + ' ' + round(top) + ' ' + round(x + r) + ' ' + round(top) +
        'H' + round(x + thickness - r) + 'Q' + round(x + thickness) + ' ' + round(top) + ' ' + round(x + thickness) + ' ' + round(top + r) + 'V' + round(base) + 'Z"/>';
}

// Ranked horizontal bars, one row each, the value at the bar's end.
function bars(spec, lang) {
    const rows = spec.rows;
    if (rows.length < 2 || rows.length > MAX_ROWS) throw new Error(spec.id + ': bars need 2 to ' + MAX_ROWS + ' rows');
    const labels = rows.map(row => lines(label(row, lang), spec.id + ' (' + lang + ')'));
    const values = rows.map(row => number(row.value, lang, spec.format) + unitOf(spec, lang));
    const labelWidth = Math.max(...labels.flat().map(text => textWidth(text)));
    const x0 = PAD + labelWidth + 10;
    const valueWidth = Math.max(...values.map(text => textWidth(text))) + 8;
    const span = WIDTH - PAD - valueWidth - x0;
    const max = Math.max(...rows.map(row => row.value));
    // A short chart gets taller bands; a bar is never thicker than 24 units.
    const band = Math.min(rows.length <= 4 ? 56 : 36, (HEIGHT - 2 * PAD) / rows.length);
    const thickness = Math.min(24, Math.round(band * 0.56));
    const top = (HEIGHT - band * rows.length) / 2;
    let body = '<line class="a" x1="' + round(x0) + '" x2="' + round(x0) + '" y1="' + round(top) + '" y2="' + round(top + band * rows.length) + '" stroke-width="1"/>';
    rows.forEach((row, index) => {
        const y = top + band * index + (band - thickness) / 2;
        const length = max > 0 ? span * row.value / max : 0;
        const middle = round(y + thickness / 2);
        const [first, second] = labels[index];
        body += (second
            ? '<text class="t" x="' + round(x0 - 10) + '" y="' + middle + '" text-anchor="end"><tspan x="' + round(x0 - 10) + '" dy="-0.25em">' + escape(first) +
                '</tspan><tspan x="' + round(x0 - 10) + '" dy="1.15em">' + escape(second) + '</tspan></text>'
            : '<text class="t" x="' + round(x0 - 10) + '" y="' + middle + '" dy="0.35em" text-anchor="end">' + escape(first) + '</text>') +
            bar(x0, y, length, thickness) +
            '<text class="t n" x="' + round(x0 + length + 6) + '" y="' + middle + '" dy="0.35em">' + escape(values[index]) + '</text>';
    });
    return body;
}

// The value axis: a round step (1, 2, 2.5 or 5 times a power of ten) for 4 to 6 intervals, whichever
// ends closest above the largest value; a count's step is at least 1.
function niceAxis(max, percent) {
    let best = null;
    for (const intervals of [4, 5, 6]) {
        const raw = max / intervals;
        const power = 10 ** Math.floor(Math.log10(raw));
        let step = [1, 2, 2.5, 5, 10].map(factor => power * factor).find(candidate => candidate >= raw);
        if (!percent) step = Math.max(1, step);
        const top = step * Math.ceil(max / step - 1e-9);
        if (!best || top < best.top - 1e-9) best = { step, top };
    }
    return best;
}

// Columns over time or another order, with a value axis. The last, the first, the largest and the
// smallest column carry their figure, in that order of priority: above the tallest column under it,
// clear of the axis labels, and left to the table under the chart when it would touch one already placed.
function columns(spec, lang) {
    const rows = spec.rows;
    if (rows.length < 2 || rows.length > MAX_COLUMNS) throw new Error(spec.id + ': columns need 2 to ' + MAX_COLUMNS + ' rows');
    const max = Math.max(...rows.map(row => row.value));
    if (!(max > 0)) throw new Error(spec.id + ': columns need a value above zero');
    const { step, top } = niceAxis(max, spec.format === 'percent');
    // A percent tick shows as many decimals as its step needs: 20% none, 2.5% one, 0.25% two.
    let digits = 0;
    while (spec.format === 'percent' && digits < 3 && Math.abs(Math.round(step * 100 * 10 ** digits) - step * 100 * 10 ** digits) > 1e-6) digits += 1;
    const ticks = [];
    for (let k = 0; k * step <= top + step / 2; k += 1) ticks.push(Math.round(k * step * 1e6) / 1e6);
    const tickWidth = Math.max(...ticks.map(value => textWidth(number(value, lang, spec.format, digits), SMALL)));
    const x0 = PAD + tickWidth + 8;
    const plotTop = PAD + 18;
    const base = HEIGHT - PAD - 22;
    const band = (WIDTH - PAD - x0) / rows.length;
    const thickness = Math.min(24, Math.round(band * 0.6));
    for (const row of rows) {
        if (textWidth(label(row, lang), SMALL) > band - 2) throw new Error(spec.id + ': the label "' + label(row, lang) + '" is wider than its column (' + lang + ')');
    }
    const heightOf = value => (base - plotTop) * value / top;
    const left = index => x0 + band * index + (band - thickness) / 2;
    let body = '';
    for (const value of ticks) {
        const y = round(base - heightOf(value));
        body += '<line class="' + (value === 0 ? 'a' : 'g') + '" x1="' + round(x0) + '" x2="' + (WIDTH - PAD) + '" y1="' + y + '" y2="' + y + '" stroke-width="1"/>' +
            '<text class="m n" x="' + round(x0 - 8) + '" y="' + y + '" dy="0.35em" text-anchor="end" style="font-size:' + SMALL + 'px">' + escape(number(value, lang, spec.format, digits)) + '</text>';
    }
    const largest = rows.reduce((best, row, index) => (row.value > rows[best].value ? index : best), 0);
    const smallest = rows.reduce((best, row, index) => (row.value < rows[best].value ? index : best), 0);
    const placed = [];
    for (const index of [rows.length - 1, 0, largest, smallest]) {
        if (placed.some(other => other.index === index)) continue;
        const text = number(rows[index].value, lang, spec.format);
        const half = textWidth(text, SMALL) / 2;
        // Centred over its column, but inside the plot: never over the axis labels or past the edge.
        const middle = Math.min(Math.max(x0 + band * index + band / 2, x0 + 2 + half), WIDTH - PAD - half);
        const from = middle - half - 3;
        const to = middle + half + 3;
        const under = rows.filter((_, other) => left(other) < to && left(other) + thickness > from);
        const y = base - Math.max(...under.map(row => heightOf(row.value))) - 6;
        // Another figure is touched when their boxes (a line of text, with a little air) overlap.
        if (placed.some(other => other.from < to && from < other.to && Math.abs(other.y - y) < SMALL + 3)) continue;
        placed.push({ index, text, middle, from, to, y });
    }
    rows.forEach((row, index) => {
        body += column(left(index), base, heightOf(row.value), thickness) +
            '<text class="m" x="' + round(left(index) + thickness / 2) + '" y="' + round(base + 16) + '" text-anchor="middle" style="font-size:' + SMALL + 'px">' + escape(label(row, lang)) + '</text>';
    });
    for (const figure of placed.sort((a, b) => a.index - b.index)) {
        body += '<text class="t n" x="' + round(figure.middle) + '" y="' + round(figure.y) + '" text-anchor="middle" style="font-size:' + SMALL + 'px">' + escape(figure.text) + '</text>';
    }
    return body;
}

function renderChart(spec, lang) {
    if (!spec || !Array.isArray(spec.rows) || !spec.rows.every(row => Number.isFinite(row.value) && row.value >= 0 && (spec.format !== 'percent' || row.value <= 1))) {
        throw new Error((spec && spec.id) + ': every row needs a value of zero or more');
    }
    const title = spec.title && spec.title[lang];
    if (typeof title !== 'string' || !title.trim()) throw new Error(spec.id + ': the chart needs a title in ' + lang);
    if (spec.unit && (typeof spec.unit[lang] !== 'string' || !spec.unit[lang].trim())) throw new Error(spec.id + ': the chart\'s unit needs a form in ' + lang);
    const body = spec.kind === 'columns' ? columns(spec, lang) : spec.kind === 'bars' ? bars(spec, lang) : null;
    if (body === null) throw new Error(spec.id + ': unknown chart kind');
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + WIDTH + '" height="' + HEIGHT + '" viewBox="0 0 ' + WIDTH + ' ' + HEIGHT + '" role="img" lang="' + lang + '">' +
        '<title>' + escape(title) + '</title><style>' + STYLE + '</style>' +
        '<rect class="s" width="' + WIDTH + '" height="' + HEIGHT + '" rx="12"/>' + body + '</svg>\n';
}

function readSpecs(directory = CHARTS) {
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory).filter(name => name.endsWith('.json')).sort().map(name => {
        const spec = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
        if (spec.id !== name.slice(0, -'.json'.length)) throw new Error(name + ': id must match the file name');
        return spec;
    });
}

const outputPath = (id, lang, directory = OUTPUT) => path.join(directory, id + '.' + lang + '.svg');

function main(argv = process.argv.slice(2)) {
    const check = argv.includes('--check');
    const specs = readSpecs();
    const stale = [];
    if (!check) fs.mkdirSync(OUTPUT, { recursive: true });
    for (const spec of specs) {
        for (const lang of LANGS) {
            const svg = renderChart(spec, lang);
            const file = outputPath(spec.id, lang);
            if (check) {
                if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== svg) stale.push(path.relative(process.cwd(), file));
            } else fs.writeFileSync(file, svg);
        }
    }
    if (stale.length) {
        console.error('Charts that differ from their data (run npm run blog:charts): ' + stale.join(', '));
        process.exitCode = 1;
    } else console.log((check ? 'Checked ' : 'Wrote ') + specs.length * LANGS.length + ' guide charts.');
}

if (require.main === module) main();

module.exports = { renderChart, readSpecs, outputPath, textWidth, LANGS, WIDTH, HEIGHT, CHARTS, OUTPUT };
