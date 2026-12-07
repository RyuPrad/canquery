// What's in this data: the summary of a table that a resource or dataset page
// shows (server/services/dataSummary.js builds it), checked before anything is
// drawn and worded in the page's language. The server's HTML says the same
// sentences in English with the same functions; a test keeps the two in step.
import { isChart } from './chartContract.js';
import { fmtInt, humanize } from '../components/charts/theme.js';

const SUMMARY_VERSION = 1;
export const COLUMN_TYPES = ['text', 'number', 'date', 'datetime', 'time', 'boolean', 'other'];

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string';
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const nullable = (value, check) => value === null || value === undefined || check(value);
const day = (value) => text(value) && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isColumn = (column) => record(column) && text(column.id) && text(column.label) &&
  nullable(column.type, text) && nullable(column.role, text);
const isPreview = (rows) => Array.isArray(rows) && rows.every((row) => Array.isArray(row) && row.every((cell) => cell === null || text(cell)));
const isTable = (table) => record(table) && (table.origin === 'datastore' || table.origin === 'prepared') &&
  nullable(table.read_at, (value) => text(value) && !Number.isNaN(Date.parse(value))) && nullable(table.rows, count) &&
  count(table.columns_total) && Array.isArray(table.columns) && table.columns.every(isColumn) && nullable(table.shape, text) &&
  nullable(table.preview, isPreview) &&
  nullable(table.charts, (charts) => record(charts) && nullable(charts.en, isChart) && nullable(charts.fr, isChart));

/** Is this what the server sends as a summary? Fields it does not know are ignored. */
export function isDataSummary(value) {
  return record(value) && value.version === SUMMARY_VERSION &&
    nullable(value.resource, (resource) => record(resource) && text(resource.id) && record(resource.title)) &&
    nullable(value.table, isTable) && (!value.table || record(value.resource)) &&
    nullable(value.coverage, (coverage) => record(coverage) && day(coverage.start) && nullable(coverage.end, day)) &&
    nullable(value.frequency, text) && Boolean(value.table || value.coverage || value.frequency);
}

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (match, key) =>
  (values[key] === undefined || values[key] === null ? match : String(values[key])));
// `t` answers with the key itself when it has no string for it.
const known = (t, key) => { const value = t(key); return value && value !== key ? value : null; };
const plural = (t, prefix, value, lang) => fill(t(prefix + (value === 1 ? '_one' : '_other')), { count: fmtInt(value, lang) });

/** "2011 to 2025", "2011-04-01 to 2023-03-31", "2011 onward", "the year 2024". */
export function periodText(coverage, t) {
  const whole = coverage.start.endsWith('-01-01') && (!coverage.end || coverage.end.endsWith('-12-31'));
  const start = whole ? coverage.start.slice(0, 4) : coverage.start;
  if (!coverage.end) return fill(t('summary.period_from'), { start });
  const end = whole ? coverage.end.slice(0, 4) : coverage.end;
  if (whole && start === end) return fill(t('summary.period_year'), { start });
  return fill(t('summary.period_range'), { start, end });
}

/** The summary's sentences, in order: the table's size and read date, its shape, then the publisher's span and frequency. */
export function summarySentences(summary, t, lang) {
  const sentences = [];
  const table = summary && summary.table;
  if (table) {
    const columns = plural(t, 'summary.columns', table.columns_total, lang);
    const rows = table.rows === null || table.rows === undefined ? null : plural(t, 'summary.rows', table.rows, lang);
    const date = table.read_at ? table.read_at.slice(0, 10) : null;
    if (table.origin === 'prepared') {
      if (rows) sentences.push(fill(t('summary.size_prepared'), { rows, columns }));
      if (date) sentences.push(fill(t('summary.read_prepared'), { date }));
    } else {
      // A live table changes: its size is what CanQuery read on that day.
      sentences.push(fill(t('summary.size_live' + (rows ? '' : '_columns') + (date ? '_read' : '')), { rows, columns, date }));
    }
    const shape = table.shape ? known(t, 'summary.shape.' + table.shape) : null;
    if (shape) sentences.push(shape);
  }
  if (summary && summary.coverage) sentences.push(fill(t('summary.coverage'), { period: periodText(summary.coverage, t) }));
  const frequency = summary && summary.frequency ? known(t, 'summary.freq.' + summary.frequency) : null;
  if (frequency) sentences.push(fill(t('summary.frequency'), { frequency }));
  return sentences;
}

/** The one type every listed column is recorded as, or null when they differ or are not recorded. */
export function uniformType(table) {
  const types = new Set(table.columns.map((column) => column.type));
  const [type] = types;
  return types.size === 1 && COLUMN_TYPES.includes(type) ? type : null;
}

/** The caption of the columns table: it names the type once when every listed column has it. */
export function columnsCaption(table, t, lang) {
  const type = uniformType(table);
  const values = { shown: fmtInt(table.columns.length, lang), total: fmtInt(table.columns_total, lang), type: type ? t('summary.type_word.' + type) : null };
  const some = table.columns_total > table.columns.length;
  if (type) return fill(t(some ? 'summary.columns_some_typed' : 'summary.columns_all_typed'), values);
  return some ? fill(t('summary.columns_some'), values) : t('summary.columns_all');
}

export const typeText = (type, t) => t('summary.type.' + (COLUMN_TYPES.includes(type) ? type : 'unknown'));
export const roleText = (role, t) => (role ? known(t, 'chart.role.' + role) : null);

/**
 * The chart for the page's language. An English page shows the English chart
 * alone, as the server's HTML does; a French page the French one, else the
 * English one worded in French.
 */
export function summaryChart(table, lang) {
  const charts = table && table.charts;
  if (!charts) return null;
  return (lang === 'fr' ? charts.fr || charts.en : charts.en) || null;
}

/** The heading of a chart table's first column: the axis's name, else what its rows are. */
export const chartAxisHeading = (chart, t) =>
  humanize(chart.x.label || '') || t(chart.x.type === 'time' ? 'summary.chart_period' : 'summary.chart_group');
