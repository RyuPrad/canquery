// The "What's in this data" section of a page's server HTML, in English, from
// a summary (services/dataSummary.js): its sentences, the table's columns with
// their recorded types (and what the chart engine read them as), a dataset
// page's link to the file and its first rows, and the chart as a table of its
// points. Every value is escaped; the section stays within its byte budget by
// dropping the chart, then the first rows, then the columns.
const seo = require('./seoMeta');
const words = require('./dataSummary');

const SECTION_BYTES = 24 * 1024;

const esc = value => seo.escapeHtml(String(value == null ? '' : value));
const tableHtml = (caption, head, rows) => '<div class="overflow-x-auto"><table>' + (caption ? '<caption>' + esc(caption) + '</caption>' : '') +
    '<thead><tr>' + head.map(cell => '<th scope="col">' + esc(cell) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + row.map((cell, index) => index === 0
        ? '<th scope="row">' + esc(cell) + '</th>' : '<td>' + (cell === null ? '' : esc(cell)) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>';

// Every column's recorded type, or one caption that names it when they all share it.
function columnsHtml(table) {
    const roles = table.columns.some(column => words.roleText(column.role));
    const types = !words.uniformType(table);
    const head = [words.TEXT['summary.col_name']].concat(types ? [words.TEXT['summary.col_type']] : [], roles ? [words.TEXT['chart.readout_role']] : []);
    return tableHtml(words.columnsCaption(table), head, table.columns.map(column => [column.label || column.id]
        .concat(types ? [words.typeText(column.type)] : [], roles ? [words.roleText(column.role) || ''] : [])));
}

// A dataset page's first rows of its table; the table's own page shows the table itself.
function previewHtml(table) {
    if (!Array.isArray(table.preview) || !table.preview.length) return '';
    const width = table.preview[0].length;
    const head = table.columns.slice(0, width).map(column => column.label || column.id);
    return '<h3>' + esc(words.TEXT['summary.first_rows']) + '</h3><div class="overflow-x-auto"><table><thead><tr>' +
        head.map(cell => '<th scope="col">' + esc(cell) + '</th>').join('') + '</tr></thead><tbody>' +
        table.preview.map(row => '<tr>' + row.map(cell => '<td>' + (cell === null ? '' : esc(cell)) + '</td>').join('') + '</tr>').join('') +
        '</tbody></table></div>';
}

function chartHtml(chart) {
    if (!chart) return '';
    const subtitle = words.chartSubtitle(chart);
    const head = [words.cut(words.chartAxisHeading(chart), 120),
        words.TEXT[chart.y.agg === 'count' ? 'summary.chart_records' : 'summary.chart_value']];
    const rows = words.chartTableRows(chart);
    return '<figure data-cq-summary-chart="' + esc(chart.kind) + '"><figcaption>' + esc(words.TEXT['summary.chart']) + ' <strong>' +
        esc(words.chartTitle(chart)) + '</strong>' + (subtitle ? ' · ' + esc(subtitle) : '') + '</figcaption>' + tableHtml('', head, rows) + '</figure>';
}

let renderWarned = false;

/**
 * The section, or '' when the summary says nothing. `dataset` is set on a
 * dataset page: the section then names its file and shows its first rows.
 * Never throws: a summary it cannot render leaves the page as it was.
 */
function renderDataSummary(summary, options = {}) {
    try {
        return renderSection(summary, options);
    } catch (err) {
        if (!renderWarned) console.warn('Data summary not rendered:', err.message);
        renderWarned = true;
        return '';
    }
}

function renderSection(summary, { dataset = false } = {}) {
    if (!summary) return '';
    const table = summary.table;
    const kind = table ? table.origin : 'record';
    const lead = (dataset && summary.resource ? '<p>' + esc(words.TEXT['summary.from_file']) + ' <a href="/resources/' +
        esc(encodeURIComponent(summary.resource.id)) + '">' + esc(summary.resource.title.en || summary.resource.title.fr || summary.resource.id) + '</a></p>' : '');
    const sentences = words.summarySentences(summary);
    const text = sentences.length ? '<p>' + esc(sentences.join(' ')) + '</p>' : '';
    const variants = table ? [
        [columnsHtml(table), dataset ? previewHtml(table) : '', chartHtml(table.charts && table.charts.en)],
        [columnsHtml(table), dataset ? previewHtml(table) : '', ''],
        [columnsHtml(table), '', ''],
        ['', '', '']
    ] : [['', '', '']];
    for (const [columns, preview, chart] of variants) {
        const body = lead + text + columns + preview + chart;
        if (!body) return '';
        const html = '<section data-cq-summary="' + kind + '"><h2>' + esc(words.TEXT['summary.title']) + '</h2>' + body + '</section>';
        if (Buffer.byteLength(html) <= SECTION_BYTES) return html;
    }
    return '';
}

module.exports = { renderDataSummary, SECTION_BYTES };
