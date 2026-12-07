import { useId } from 'react';
import { Link } from 'react-router-dom';
import { useLang } from '../i18n.jsx';
import MiniChart from './charts/MiniChart.jsx';
import { cardView, chartRecords, chartSubtitle, chartSummary, chartTitle, miniChartOf } from './charts/chartText.js';
import { fmtInt, fmtNum, humanize } from './charts/theme.js';
import { columnsCaption, roleText, summaryChart, summarySentences, typeText, uniformType } from '../utils/dataSummary.js';

// One chart the engine drew from the whole prepared table: its drawing and
// its figures, which the server's HTML lists the same way.
function SummaryChart({ chart }) {
  const { t, lang } = useLang();
  const headingId = useId();
  const mini = miniChartOf(cardView(chart), t);
  const subtitle = chartSubtitle(chart, t, lang);
  const records = chartRecords(chart, t, lang);
  return (
    <figure className="space-y-2" data-cq-summary-chart={chart.kind} aria-labelledby={headingId}>
      <figcaption id={headingId} className="text-sm">
        {t('summary.chart')}: <strong>{chartTitle(chart, t)}</strong>
        {subtitle && <span className="text-base-content/60"> · {subtitle}</span>}
      </figcaption>
      <div className="max-w-md">
        <MiniChart kind={mini.kind} points={mini.points} context={mini.context} animate={false} />
      </div>
      <p className="sr-only">{chartSummary(chart, t, lang)}</p>
      <div className="overflow-x-auto">
        <table className="table table-xs w-auto">
          <thead>
            <tr>
              <th scope="col">{humanize(chart.x.label || '')}</th>
              <th scope="col">{t(chart.y.agg === 'count' ? 'summary.chart_records' : 'summary.chart_value')}</th>
            </tr>
          </thead>
          <tbody>
            {records.map((row, index) => (
              <tr key={index}>
                <th scope="row" className="font-normal">{row.key}</th>
                <td>{row.value === null ? '' : chart.y.agg === 'count' ? fmtInt(row.value, lang) : fmtNum(row.value, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

// What's in this data: a table's size, columns and types, the span the
// publisher states and, for a prepared copy, how CanQuery reads it and one
// chart. `dataset` is set on a dataset page: the section then names its file
// and shows its first rows (the file's own page shows the whole table).
export default function DataSummary({ summary, dataset = false }) {
  const { t, lang } = useLang();
  if (!summary) return null;
  const table = summary.table;
  const sentences = summarySentences(summary, t, lang);
  const chart = summaryChart(table, lang);
  const roles = Boolean(table && table.columns.some((column) => roleText(column.role, t)));
  // When every column has one recorded type, the caption names it once.
  const types = Boolean(table && !uniformType(table));
  const preview = dataset && table && Array.isArray(table.preview) && table.preview.length ? table.preview : null;
  const file = summary.resource;
  return (
    <section data-cq-summary={table ? table.origin : 'record'} className="cq-card p-4 sm:p-5 space-y-3 min-w-0">
      <h2 className="text-base font-semibold">{t('summary.title')}</h2>
      {dataset && file && (
        <p className="text-sm">
          {t('summary.from_file')}{' '}
          <Link to={'/resources/' + encodeURIComponent(file.id)} className="link" data-analytics-event="resource_open"
            data-analytics-resource-id={file.id} data-analytics-source="dataset_summary">
            {file.title[lang] || file.title.en || file.title.fr || file.id}
          </Link>
        </p>
      )}
      {sentences.length > 0 && <p className="text-sm leading-relaxed break-words">{sentences.join(' ')}</p>}
      {table && table.columns.length > 0 && (
        <div className="overflow-x-auto">
          <table className="table table-sm w-full">
            <caption className="text-left text-xs text-base-content/60">{columnsCaption(table, t, lang)}</caption>
            <thead>
              <tr>
                <th scope="col">{t('summary.col_name')}</th>
                {types && <th scope="col">{t('summary.col_type')}</th>}
                {roles && <th scope="col">{t('chart.readout_role')}</th>}
              </tr>
            </thead>
            <tbody>
              {table.columns.map((column) => (
                <tr key={column.id}>
                  <th scope="row" className="font-normal break-all">{column.label || column.id}</th>
                  {types && <td>{typeText(column.type, t)}</td>}
                  {roles && <td>{roleText(column.role, t) || ''}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {preview && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t('summary.first_rows')}</h3>
          <div className="overflow-x-auto">
            <table className="table table-xs w-full">
              <thead>
                <tr>{table.columns.slice(0, preview[0].length).map((column) => <th scope="col" key={column.id}>{column.label || column.id}</th>)}</tr>
              </thead>
              <tbody>
                {preview.map((row, index) => (
                  <tr key={index}>{row.map((cell, column) => <td key={column} className="break-words">{cell ?? ''}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {chart && <SummaryChart chart={chart} />}
    </section>
  );
}
