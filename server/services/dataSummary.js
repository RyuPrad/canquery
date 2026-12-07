// What's in this data: CanQuery's own short account of one table, shown in the
// server HTML of the table's page and of its dataset's page, and drawn by the
// application from the same object. It says only what CanQuery holds already:
// a live table's stored first rows (services/rowSamples.js: the table's size,
// its columns and the types the portal records), a pinned prepared copy's
// reading by the chart engine (what each column holds, the table's shape and
// one chart computed from the whole table) and the time span and update
// frequency the publisher states in its record. Every part is optional and
// bounded. No database, no upstream request, no Express: services/
// dataSummaries.js gathers the inputs and services/dataSummaryHtml.js renders
// the server's English copy, in the words client/src/utils/dataSummary.js uses.

const SUMMARY_VERSION = 1;
// The columns a summary lists: as many as a stored sample keeps.
const MAX_COLUMNS = 20;
// The first rows a dataset page shows of its table.
const PREVIEW_ROWS = 5;
const PREVIEW_COLUMNS = 8;
const PREVIEW_CELL_CHARS = 80;
const LABEL_CHARS = 120;
const TITLE_CHARS = 200;
// The most points a chart of the engine carries (candidates.js LIMITS.periods).
const CHART_POINTS = 60;
const CHART_BYTES = 16 * 1024;
const SUMMARY_BYTES = 48 * 1024;
// A stated span that starts before this year, or ends decades ahead, is a placeholder.
const FIRST_YEAR = 1600;
const FUTURE_YEARS = 5;

const TYPE_NAMES = {
    text: ['text', 'varchar', 'character varying', 'char', 'character', 'bpchar', 'citext', 'string', 'name'],
    number: ['integer', 'int', 'int2', 'int4', 'int8', 'smallint', 'bigint', 'numeric', 'decimal', 'real', 'float',
        'float4', 'float8', 'double precision', 'double', 'number', 'money'],
    date: ['date'],
    datetime: ['timestamp', 'timestamptz', 'timestamp with time zone', 'timestamp without time zone', 'datetime'],
    time: ['time', 'timetz', 'time with time zone', 'time without time zone'],
    boolean: ['bool', 'boolean']
};
const TYPE_OF = new Map(Object.entries(TYPE_NAMES).flatMap(([kind, names]) => names.map(name => [name, kind])));
const COLUMN_TYPES = [...Object.keys(TYPE_NAMES), 'other'];
// The table shapes the chart engine names (charts/model.js).
const SHAPES = ['records', 'statistics', 'wide', 'long_measures', 'dictionary', 'stacked'];
// The update frequencies of the federal catalogue's records (ISO 8601 durations and its own words).
const FREQUENCIES = ['P1D', 'P1W', 'P0.5M', 'P1M', 'P3M', 'P6M', 'P1Y', 'P2Y', 'P5Y', 'continual', 'as_needed', 'irregular', 'not_planned'];
const CHART_KINDS = new Set(['bars', 'line', 'donut']);
const ROLE_RE = /^[a-z_]{1,24}$/;

/** A type as the summary names it, from the portal's or the prepared copy's recorded type; null when none is recorded. */
function columnType(value) {
    const name = String(value == null ? '' : value).trim().toLowerCase().replace(/\s*\(.*\)$/, '');
    if (!name) return null;
    return TYPE_OF.get(name) || 'other';
}

// Display text: control characters become spaces, runs of space collapse, and
// a long value is cut on whole characters.
function cut(value, limit) {
    // eslint-disable-next-line no-control-regex
    const text = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim();
    const characters = Array.from(text);
    return characters.length > limit ? characters.slice(0, limit - 1).join('') + '…' : text;
}

function count(value) {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function instant(value) {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

// The first rows of the listed columns, cells cut short. `ids` are the listed
// columns' own ids; each cell is taken from that id's position among the
// sample's fields, whatever else the sample holds.
function previewOf(ids, fields, records) {
    const shown = ids.slice(0, PREVIEW_COLUMNS);
    const index = new Map();
    (Array.isArray(fields) ? fields : []).forEach((field, position) => {
        if (field && field.id !== null && field.id !== undefined && !index.has(String(field.id))) index.set(String(field.id), position);
    });
    if (!shown.length || !shown.every(id => index.has(id))) return null;
    const rows = (Array.isArray(records) ? records : []).filter(Array.isArray).slice(0, PREVIEW_ROWS).map(record => shown.map(id => {
        const value = record[index.get(id)];
        return value === null || value === undefined || value === '' ? null : cut(value, PREVIEW_CELL_CHARS);
    }));
    return rows.length ? rows : null;
}

const listedColumn = column => ({ id: cut(column.id, LABEL_CHARS), label: cut(column.label || column.id, LABEL_CHARS) || cut(column.id, LABEL_CHARS),
    type: columnType(column.type), role: null });

/**
 * A table's part of a summary from the first rows a page holds (the shape of
 * services/rowSamples.js, with its origin and read time): a live table's stored
 * sample, or a prepared copy's first page when its reading is not warm yet.
 * A file's sample (an unprepared CSV) says nothing of the whole table.
 */
function sampleTable(sample) {
    if (!sample || !Array.isArray(sample.fields)) return null;
    const origin = sample.origin === 'datastore' || sample.origin === 'prepared' ? sample.origin : null;
    const fields = sample.fields.filter(field => field && field.id !== null && field.id !== undefined && String(field.id) !== '');
    if (!origin || !fields.length) return null;
    const listed = fields.slice(0, MAX_COLUMNS);
    const columns = listed.map(field => listedColumn({ id: String(field.id), label: field.label, type: field.type }));
    const total = count(sample.columns_total);
    return {
        origin,
        read_at: instant(sample.read_at),
        rows: count(sample.upstream_total),
        columns_total: Math.max(total === null ? 0 : total, columns.length),
        columns,
        shape: null,
        preview: previewOf(listed.map(field => String(field.id)), sample.fields, sample.records),
        charts: null
    };
}

/**
 * The chart a summary shows: the engine's first chart that suits a card and
 * needs no caution beside it, as small as a page section allows.
 */
function summaryChart(analysis) {
    const charts = analysis && Array.isArray(analysis.charts) ? analysis.charts : [];
    const chart = charts.find(entry => entry && entry.fit && entry.fit.card === true && CHART_KINDS.has(entry.kind) &&
        entry.x && entry.y && !entry.y.lower_bound && Array.isArray(entry.points) && entry.points.length > 1 && entry.points.length <= CHART_POINTS &&
        !(Array.isArray(entry.notes) && entry.notes.some(note => note && note.level === 'caution')));
    return chart && Buffer.byteLength(JSON.stringify(chart)) <= CHART_BYTES ? chart : null;
}

/**
 * A pinned prepared copy's part of a summary: its recorded columns and size,
 * what the chart engine read each column as and the table's shape (when the
 * engine could read it), one chart per language, and its first rows.
 *
 * @param {{ columns?: object[], rowCount?: unknown, preparedAt?: unknown, sample?: object | null,
 *   analyses?: { en?: object | null, fr?: object | null } }} input
 */
function preparedTable({ columns, rowCount, preparedAt, sample = null, analyses = {} } = {}) {
    const recorded = (Array.isArray(columns) ? columns : []).filter(column => column && column.id && column.id !== '_id');
    if (!recorded.length) return null;
    const model = analyses.en && analyses.en.model;
    const roles = new Map((model && Array.isArray(model.columns) ? model.columns : []).map(column => [column && column.id, column && column.role]));
    const listed = recorded.slice(0, MAX_COLUMNS);
    const shown = listed.map(column => {
        const role = roles.get(column.id);
        return { ...listedColumn({ id: column.id, label: column.original_label, type: column.type }), role: ROLE_RE.test(role || '') ? role : null };
    });
    const charts = { en: summaryChart(analyses.en), fr: summaryChart(analyses.fr) };
    return {
        origin: 'prepared',
        read_at: instant(preparedAt),
        rows: count(rowCount),
        columns_total: recorded.length,
        columns: shown,
        shape: model && SHAPES.includes(model.shape) ? model.shape : null,
        preview: sample && Array.isArray(sample.fields) ? previewOf(listed.map(column => String(column.id)), sample.fields, sample.records) : null,
        charts: charts.en || charts.fr ? charts : null
    };
}

// A day as YYYY-MM-DD from a catalogue value ("2011-01-01 00:00:00", a Date),
// or null when it is not a real day.
function dayOf(value) {
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null;
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(String(value == null ? '' : value).trim());
    if (!match) return null;
    const day = match[1] + '-' + match[2] + '-' + match[3];
    const date = new Date(day + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : null;
}

/**
 * The time span the publisher states for its data ({ start, end }, end null
 * when none is stated), or null when the dates read as placeholders:
 * "0001-01-01", an end decades ahead ("2100-01-01" means no end) and
 * "1900-01-01" without a real end, which states nothing.
 */
function coverageOf(startValue, endValue, now = new Date()) {
    const start = dayOf(startValue);
    if (!start) return null;
    const year = now.getUTCFullYear();
    const startYear = Number(start.slice(0, 4));
    if (startYear < FIRST_YEAR || startYear > year + 1) return null;
    let end = dayOf(endValue);
    if (end && Number(end.slice(0, 4)) > year + FUTURE_YEARS) end = null;
    // "1900-01-01" with no real end states nothing.
    if (start === '1900-01-01' && !end) return null;
    if (end && end < start) return null;
    return { start, end };
}

/** The publisher's stated update frequency when it is one the summary can word, else null. */
function frequencyOf(value) {
    const code = String(value == null ? '' : value).trim();
    return FREQUENCIES.includes(code) ? code : null;
}

const titleOf = title => ({ en: cut(title && title.en, TITLE_CHARS), fr: cut(title && title.fr, TITLE_CHARS) });

/**
 * A summary, or null when there is nothing to say. `resource` names the file
 * the table part describes (a dataset page links it); `onlyTable` says the
 * dataset has no other table, so its columns describe the dataset itself.
 * Bounded: the chart goes first, then the first rows, then the whole table part.
 *
 * @param {{ resource?: { id: string, title: { en?: string, fr?: string } } | null, table?: object | null,
 *   coverage?: { start: string, end: string | null } | null, frequency?: string | null, onlyTable?: boolean }} parts
 */
function buildSummary({ resource = null, table = null, coverage = null, frequency = null, onlyTable = false } = {}) {
    const tablePart = table && resource && resource.id ? table : null;
    if (!tablePart && !coverage && !frequency) return null;
    let summary = {
        version: SUMMARY_VERSION,
        resource: tablePart ? { id: String(resource.id), title: titleOf(resource.title) } : null,
        table: tablePart,
        coverage: coverage || null,
        frequency: frequency || null,
        only_table: Boolean(tablePart && onlyTable)
    };
    const fits = () => Buffer.byteLength(JSON.stringify(summary)) <= SUMMARY_BYTES;
    if (!fits() && summary.table) summary = { ...summary, table: { ...summary.table, charts: null } };
    if (!fits() && summary.table) summary = { ...summary, table: { ...summary.table, preview: null } };
    if (!fits()) summary = { ...summary, resource: null, table: null, only_table: false };
    return summary.table || summary.coverage || summary.frequency ? summary : null;
}

// --- Structured data ------------------------------------------------------

/** schema.org temporalCoverage: an ISO 8601 interval, open-ended with "..". */
function temporalCoverage(coverage) {
    return coverage && coverage.start ? coverage.start + '/' + (coverage.end || '..') : null;
}

/** schema.org variableMeasured for a dataset whose one table the summary lists. */
function variableMeasured(summary) {
    if (!summary || !summary.only_table || !summary.table) return null;
    const labels = [...new Set(summary.table.columns.map(column => column.label).filter(Boolean))];
    return labels.length ? labels : null;
}

// --- Words -----------------------------------------------------------------
// The English strings, with the keys client/src/i18n.jsx gives them; a test
// keeps the two in step, and the application words the same summary with the
// same functions (client/src/utils/dataSummary.js).

const TEXT = {
    'summary.title': 'What’s in this data',
    'summary.from_file': 'From the file:',
    'summary.size_live': 'The publisher’s live table has {rows} and {columns}.',
    'summary.size_live_columns': 'The publisher’s live table has {columns}.',
    'summary.size_live_read': 'When CanQuery read it on {date}, the publisher’s live table had {rows} and {columns}.',
    'summary.size_live_columns_read': 'When CanQuery read it on {date}, the publisher’s live table had {columns}.',
    'summary.size_prepared': 'CanQuery’s prepared copy of this file has {rows} and {columns}.',
    'summary.rows_one': '{count} row',
    'summary.rows_other': '{count} rows',
    'summary.columns_one': '{count} column',
    'summary.columns_other': '{count} columns',
    'summary.read_prepared': 'CanQuery prepared it on {date}.',
    'summary.coverage': 'The publisher says the data covers {period}.',
    'summary.period_range': '{start} to {end}',
    'summary.period_from': '{start} onward',
    'summary.period_year': 'the year {start}',
    'summary.frequency': 'Update frequency stated by the publisher: {frequency}.',
    'summary.freq.P1D': 'daily',
    'summary.freq.P1W': 'weekly',
    'summary.freq.P0.5M': 'twice a month',
    'summary.freq.P1M': 'monthly',
    'summary.freq.P3M': 'quarterly',
    'summary.freq.P6M': 'every six months',
    'summary.freq.P1Y': 'yearly',
    'summary.freq.P2Y': 'every two years',
    'summary.freq.P5Y': 'every five years',
    'summary.freq.continual': 'continual',
    'summary.freq.as_needed': 'as needed',
    'summary.freq.irregular': 'irregular',
    'summary.freq.not_planned': 'no further updates planned',
    'summary.shape.records': 'CanQuery reads it as a table of records, one per row.',
    'summary.shape.statistics': 'CanQuery reads it as a table of figures for groups or periods.',
    'summary.shape.wide': 'CanQuery reads it as a table with periods as columns.',
    'summary.shape.long_measures': 'CanQuery reads it as a table in which one column says what each value measures.',
    'summary.shape.dictionary': 'CanQuery reads it as a list of codes or terms and what they mean.',
    'summary.shape.stacked': 'CanQuery reads it as several tables stacked in one file.',
    'summary.columns_all': 'Its columns',
    'summary.columns_some': 'The first {shown} of its {total} columns',
    'summary.columns_all_typed': 'Its columns, all recorded as {type}',
    'summary.columns_some_typed': 'The first {shown} of its {total} columns, all recorded as {type}',
    'summary.type_word.text': 'text',
    'summary.type_word.number': 'numbers',
    'summary.type_word.date': 'dates',
    'summary.type_word.datetime': 'dates and times',
    'summary.type_word.time': 'times',
    'summary.type_word.boolean': 'yes or no',
    'summary.type_word.other': 'other types',
    'summary.col_name': 'Column',
    'summary.col_type': 'Recorded type',
    'summary.type.text': 'Text',
    'summary.type.number': 'Number',
    'summary.type.date': 'Date',
    'summary.type.datetime': 'Date and time',
    'summary.type.time': 'Time',
    'summary.type.boolean': 'Yes or no',
    'summary.type.other': 'Other',
    'summary.type.unknown': 'Not recorded',
    'summary.first_rows': 'Its first rows',
    'summary.chart': 'A chart CanQuery drew from the whole table:',
    'summary.chart_value': 'Value',
    'summary.chart_records': 'Records',
    'summary.chart_period': 'Period',
    'summary.chart_group': 'Group',
    // The chart engine's words the summary reuses, as the Chart tab says them.
    'chart.readout_role': 'Read as',
    'chart.not_recorded': 'Not recorded',
    'chart.role.measure': 'Numbers',
    'chart.role.time': 'Dates or periods',
    'chart.role.time_part': 'Part of a date',
    'chart.role.category': 'Groups',
    'chart.role.code': 'Codes',
    'chart.role.label': 'Names',
    'chart.role.identifier': 'Identifiers',
    'chart.role.row_number': 'Row numbers',
    'chart.role.text': 'Text',
    'chart.role.coordinate': 'Coordinates',
    'chart.role.geometry': 'Map geometry',
    'chart.role.constant': 'One value throughout',
    'chart.role.empty': 'Empty',
    'chart.role.other': 'Not used',
    'chart.title.count_by': 'Records by {by}',
    'chart.title.count_over_time': 'Records over time',
    'chart.title.sum_by': '{measure} by {by}',
    'chart.title.avg_by': 'Average {measure} by {by}',
    'chart.title.max_by': 'Highest {measure} by {by}',
    'chart.title.min_by': 'Lowest {measure} by {by}',
    'chart.title.over_time': '{measure} over time',
    'chart.title.avg_over_time': 'Average {measure} over time',
    'chart.title.max_over_time': 'Highest {measure} over time',
    'chart.title.min_over_time': 'Lowest {measure} over time',
    'chart.title.wide_sum': 'Total per period',
    'chart.title.wide_avg': 'Average per period',
    'chart.sub.groups': '{total} groups',
    'chart.sub.top_groups': 'Largest {shown} of {total} groups',
    'chart.sub.period': 'In {period}',
    'chart.sub.span': '{first} – {last}'
};

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (match, key) =>
    (values[key] === undefined || values[key] === null ? match : String(values[key])));
const t = key => (Object.prototype.hasOwnProperty.call(TEXT, key) ? TEXT[key] : key);
const known = key => (Object.prototype.hasOwnProperty.call(TEXT, key) ? TEXT[key] : null);
const fmtInt = value => Math.round(Number(value)).toLocaleString('en-CA');

function fmtNum(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '-';
    const abs = Math.abs(number);
    if (abs > 0 && abs < 0.01) return new Intl.NumberFormat('en-CA', { notation: 'scientific', maximumFractionDigits: 2 }).format(number);
    if (abs >= 100000) return new Intl.NumberFormat('en-CA', { notation: 'compact', maximumFractionDigits: 1 }).format(number);
    return new Intl.NumberFormat('en-CA', { maximumFractionDigits: 2 }).format(number);
}

// The application's humanize (client/src/components/charts/theme.js).
function humanize(id) {
    const text = String(id || '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

// The application's fmtPeriod, in English.
function fmtPeriod(start, grain) {
    const match = /^(-?\d{1,6})-(\d{2})-(\d{2})/.exec(String(start == null ? '' : start));
    if (!match) return start === null || start === undefined ? '-' : String(start);
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (grain === 'year') return String(year);
    if (grain === 'fiscal_year') return year + '–' + String((year + 1) % 100).padStart(2, '0');
    if (grain === 'quarter') return 'Q' + (Math.floor((month - 1) / 3) + 1) + ' ' + year;
    const date = new Date(Date.UTC(year, month - 1, Number(match[3])));
    if (grain === 'month') return date.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', timeZone: 'UTC' });
    return date.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const plural = (prefix, value) => fill(t(prefix + (value === 1 ? '_one' : '_other')), { count: fmtInt(value) });

// "2011 to 2025", "2011-04-01 to 2023-03-31", "2011 onward", "the year 2024".
function periodText(coverage) {
    const whole = coverage.start.endsWith('-01-01') && (!coverage.end || coverage.end.endsWith('-12-31'));
    const startText = whole ? coverage.start.slice(0, 4) : coverage.start;
    if (!coverage.end) return fill(t('summary.period_from'), { start: startText });
    const endText = whole ? coverage.end.slice(0, 4) : coverage.end;
    if (whole && startText === endText) return fill(t('summary.period_year'), { start: startText });
    return fill(t('summary.period_range'), { start: startText, end: endText });
}

/** The summary's sentences, in order: the table's size and read date, its shape, then the publisher's span and frequency. */
function summarySentences(summary) {
    const sentences = [];
    const table = summary && summary.table;
    if (table) {
        const columns = plural('summary.columns', table.columns_total);
        const rows = table.rows === null ? null : plural('summary.rows', table.rows);
        const date = table.read_at ? table.read_at.slice(0, 10) : null;
        if (table.origin === 'prepared') {
            if (rows) sentences.push(fill(t('summary.size_prepared'), { rows, columns }));
            if (date) sentences.push(fill(t('summary.read_prepared'), { date }));
        } else {
            // A live table changes: its size is what CanQuery read on that day.
            const key = 'summary.size_live' + (rows ? '' : '_columns') + (date ? '_read' : '');
            sentences.push(fill(t(key), { rows, columns, date }));
        }
        if (table.shape && known('summary.shape.' + table.shape)) sentences.push(t('summary.shape.' + table.shape));
    }
    if (summary && summary.coverage) sentences.push(fill(t('summary.coverage'), { period: periodText(summary.coverage) }));
    if (summary && summary.frequency && known('summary.freq.' + summary.frequency)) {
        sentences.push(fill(t('summary.frequency'), { frequency: t('summary.freq.' + summary.frequency) }));
    }
    return sentences;
}

/** The one type every listed column is recorded as, or null when they differ or are not recorded. */
function uniformType(table) {
    const types = new Set(table.columns.map(column => column.type));
    const [type] = types;
    return types.size === 1 && COLUMN_TYPES.includes(type) ? type : null;
}

/** The caption of the columns table: it names the type once when every listed column has it. */
function columnsCaption(table) {
    const type = uniformType(table);
    const values = { shown: fmtInt(table.columns.length), total: fmtInt(table.columns_total), type: type ? t('summary.type_word.' + type) : null };
    const some = table.columns_total > table.columns.length;
    if (type) return fill(t(some ? 'summary.columns_some_typed' : 'summary.columns_all_typed'), values);
    return some ? fill(t('summary.columns_some'), values) : t('summary.columns_all');
}

const typeText = type => t('summary.type.' + (COLUMN_TYPES.includes(type) ? type : 'unknown'));
const roleText = role => (role ? known('chart.role.' + role) : null);

// The application's chartTitle (client/src/components/charts/chartText.js), in English.
function chartTitle(chart) {
    const agg = chart.y.agg;
    const time = chart.x.type === 'time';
    let key;
    if (chart.x.wide) key = agg === 'avg' ? 'chart.title.wide_avg' : 'chart.title.wide_sum';
    else if (agg === 'count') key = time ? 'chart.title.count_over_time' : 'chart.title.count_by';
    else if (time) key = agg === 'sum' || chart.single ? 'chart.title.over_time' : 'chart.title.' + agg + '_over_time';
    else key = 'chart.title.' + agg + '_by';
    const title = fill(t(key), { measure: humanize(chart.y.label || ''), by: humanize(chart.x.label || '') }).replace(/\s+/g, ' ').trim();
    return chart.x.wide && chart.y.label ? humanize(chart.y.label) + ' · ' + title : title;
}

// The application's chartSubtitle, in English, without the caution a summary's chart never carries.
function chartSubtitle(chart) {
    const parts = [];
    if (chart.period && chart.period.start) parts.push(fill(t('chart.sub.period'), { period: fmtPeriod(chart.period.start, chart.period.grain) }));
    else if (chart.span && chart.span.first) {
        parts.push(fill(t('chart.sub.span'), { first: fmtPeriod(chart.span.first, chart.span.grain), last: fmtPeriod(chart.span.last, chart.span.grain) }));
    }
    const scope = chart.scope || {};
    if (chart.x.type === 'time' && chart.time) parts.push(fmtPeriod(chart.time.first, chart.time.grain) + ' – ' + fmtPeriod(chart.time.last, chart.time.grain));
    else if (scope.complete) parts.push(fill(t('chart.sub.groups'), { total: fmtInt(scope.groups_total) }));
    else if (scope.groups_total !== undefined) parts.push(fill(t('chart.sub.top_groups'), { shown: fmtInt(scope.groups_shown), total: fmtInt(scope.groups_total) }));
    if (chart.y.unit) parts.push(chart.y.unit);
    return parts.join(' · ');
}

/** The heading of a chart table's first column: the axis's name, else what its rows are. */
function chartAxisHeading(chart) {
    return humanize(chart.x.label || '') || t(chart.x.type === 'time' ? 'summary.chart_period' : 'summary.chart_group');
}

// One point's row: its label and its value as the chart shows it.
function chartPoint(point, chart) {
    const label = point.blank ? t('chart.not_recorded') : chart.x.type === 'time' ? fmtPeriod(point.start, chart.x.grain) : String(point.label);
    return { label, value: chart.y.agg === 'count' ? fmtInt(point.value) : fmtNum(point.value) };
}

// The chart's rows in order, each period with no figure in its place with an empty
// value, as the application lists them (chartText.js chartRows).
function chartTableRows(chart) {
    const missing = chart.x.type === 'time' && chart.time && Array.isArray(chart.time.missing) ? chart.time.missing.filter(start => typeof start === 'string') : [];
    const rows = chart.points.map(point => ({ start: typeof point.start === 'string' ? point.start : null, shown: chartPoint(point, chart) }));
    if (!missing.length) return rows.map(row => [row.shown.label, row.shown.value]);
    return [...rows, ...missing.map(start => ({ start, shown: { label: fmtPeriod(start, chart.x.grain), value: null } }))]
        .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0)).map(row => [row.shown.label, row.shown.value]);
}

module.exports = {
    SUMMARY_VERSION, MAX_COLUMNS, PREVIEW_ROWS, PREVIEW_COLUMNS, PREVIEW_CELL_CHARS, CHART_POINTS, SUMMARY_BYTES, COLUMN_TYPES, SHAPES, FREQUENCIES, TEXT,
    columnType, sampleTable, preparedTable, summaryChart, coverageOf, frequencyOf, buildSummary, temporalCoverage, variableMeasured,
    summarySentences, columnsCaption, uniformType, typeText, roleText, chartTitle, chartSubtitle, chartPoint, chartTableRows, chartAxisHeading, humanize, cut
};
