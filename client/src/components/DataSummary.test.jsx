import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import DataSummary from './DataSummary.jsx';

let language = 'en';
vi.mock('../i18n.jsx', async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, useLang: () => ({ lang: language, t: (key) => original.STRINGS[language][key] ?? key }) };
});

const chart = {
  id: 'c1', kind: 'bars', fit: { card: true }, x: { type: 'category', column: 'province', label: 'province_name' },
  y: { agg: 'count', column: null, label: null }, points: [{ label: 'Ontario', value: 1234 }, { label: 'Quebec', value: 987 }, { blank: true, value: 3 }],
  notes: [], scope: { complete: true, groups_total: 3, groups_shown: 3 },
};
const summary = (overrides = {}) => ({
  version: 1, resource: { id: 'r 1', title: { en: 'Active permits (CSV)', fr: 'Permis actifs (CSV)' } },
  table: { origin: 'prepared', read_at: '2026-09-01T00:00:00.000Z', rows: 120, columns_total: 2,
    columns: [{ id: 'province', label: 'Province', type: 'text', role: 'category' }, { id: 'amount', label: 'amount', type: 'number', role: null }],
    shape: 'records', preview: [['Ontario', '5']], charts: { en: chart, fr: null } },
  coverage: { start: '2011-01-01', end: '2025-12-31' }, frequency: 'P1Y', only_table: true, ...overrides,
});
const show = (value, props = {}) => render(<MemoryRouter><DataSummary summary={value} {...props} /></MemoryRouter>);

describe('what is in the data', () => {
  test('says what a prepared copy holds, how CanQuery reads its columns, and draws its chart with its figures', () => {
    language = 'en';
    const { container } = show(summary());
    const section = container.querySelector('section[data-cq-summary="prepared"]');
    expect(within(section).getByRole('heading', { level: 2 })).toHaveTextContent('What’s in this data');
    expect(section).toHaveTextContent('CanQuery’s prepared copy of this file has 120 rows and 2 columns. CanQuery prepared it on 2026-09-01. ' +
      'CanQuery reads it as a table of records, one per row. The publisher says the data covers 2011 to 2025. Update frequency stated by the publisher: yearly.');
    const columns = within(section).getAllByRole('table')[0];
    expect(within(columns).getByText('Its columns')).toBeInTheDocument();
    expect(within(columns).getByRole('rowheader', { name: 'Province' }).closest('tr')).toHaveTextContent('ProvinceTextGroups');
    // The file's own page shows the table: no link to it, no first rows.
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByText('Its first rows')).not.toBeInTheDocument();
    const figure = container.querySelector('figure[data-cq-summary-chart="bars"]');
    expect(figure).toHaveTextContent('A chart CanQuery drew from the whole table: Records by Province name · 3 groups');
    expect(within(figure).getByRole('rowheader', { name: 'Not recorded' }).closest('tr')).toHaveTextContent('Not recorded3');
    expect(within(figure).getByRole('rowheader', { name: 'Ontario' }).closest('tr')).toHaveTextContent('1,234');
    // Every point has a bar, its length in proportion to the largest.
    const bars = [...figure.querySelectorAll('tbody div')].map((bar) => bar.style.width);
    expect(bars).toEqual(['100%', (987 / 1234) * 100 + '%', (3 / 1234) * 100 + '%']);
  });

  test('draws no bars for figures below zero, and leaves a period without a figure empty', () => {
    language = 'en';
    const line = { ...chart, kind: 'line', x: { type: 'time', grain: 'year', label: 'Year' }, y: { agg: 'sum', label: 'net', column: 'net' },
      points: [{ start: '2020-01-01', value: -5 }, { start: '2022-01-01', value: 7 }],
      time: { first: '2020-01-01', last: '2022-01-01', grain: 'year', missing: ['2021-01-01'] }, scope: { complete: true, groups_total: 3, groups_shown: 2 } };
    const { container } = show(summary({ table: { ...summary().table, charts: { en: line, fr: null } } }));
    const figure = container.querySelector('figure');
    expect([...figure.querySelectorAll('tbody tr')].map((row) => row.textContent)).toEqual(['2020-5', '2021', '20227']);
    expect(figure.querySelectorAll('tbody div')).toHaveLength(0);
  });

  test('names its file and shows its first rows on a dataset page, in French', () => {
    language = 'fr';
    show(summary(), { dataset: true });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Ce que contiennent les données');
    expect(screen.getByRole('link', { name: 'Permis actifs (CSV)' })).toHaveAttribute('href', '/resources/r%201');
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('Ses premières lignes');
    expect(screen.getByRole('columnheader', { name: 'Lue comme' })).toBeInTheDocument();
    // No French chart: the English one, worded in French.
    expect(screen.getByText('Enregistrements par Province name')).toBeInTheDocument();
  });

  test('says only what it knows', () => {
    language = 'en';
    const { container, rerender } = show(summary({ table: null, resource: null, only_table: false, frequency: null }));
    expect(container.querySelector('section[data-cq-summary="record"]')).toHaveTextContent('The publisher says the data covers 2011 to 2025.');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    rerender(<MemoryRouter><DataSummary summary={null} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });
});
