const fs = require('node:fs');
const path = require('node:path');
const summary = require('../services/dataSummary');
const { renderDataSummary, SECTION_BYTES } = require('../services/dataSummaryHtml');

const FIXTURES = JSON.parse(fs.readFileSync(path.join(__dirname, '../../client/src/utils/dataSummary.fixtures.json'), 'utf8'));
const NOW = new Date('2026-12-06T12:00:00Z');

const liveSample = (overrides = {}) => ({
    origin: 'datastore', read_at: '2026-12-05T06:07:00Z', upstream_total: '13456', columns_total: 12,
    fields: [{ id: 'STREET_NAME', label: 'Street name', type: 'text' }, { id: 'EST_COST', label: 'EST_COST', type: 'numeric' },
        { id: 'ISSUED', label: 'Issued', type: 'timestamp' }],
    records: [['KING ST W', '120000.5', '2024-01-02T00:00:00'], [null, '5', '2024-02-01']],
    ...overrides
});
const chart = (overrides = {}) => ({
    id: 'c1', kind: 'bars', fit: { tab: true, card: true, social: true },
    x: { type: 'category', column: 'province', label: 'province_name' }, y: { agg: 'count', column: null, label: null, lower_bound: false },
    points: [{ label: 'Ontario', value: 1234 }, { label: 'Quebec', value: 987 }, { blank: true, value: 3 }],
    notes: [], scope: { complete: true, groups_total: 3, groups_shown: 3 },
    ...overrides
});

describe('what a summary says of a table', () => {
    test('names a column type from what the portal or the prepared copy records', () => {
        expect(['text', 'TEXT', 'varchar', 'int4', 'INTEGER', 'numeric(10,2)', 'float8', 'DATE', 'timestamptz', 'timestamp', 'time', 'bool', '_text', 'json', '', null]
            .map(summary.columnType))
            .toEqual(['text', 'text', 'text', 'number', 'number', 'number', 'number', 'date', 'datetime', 'datetime', 'time', 'boolean', 'other', 'other', null, null]);
    });

    test('reads a live table\'s stored sample: size, columns, types and its first rows', () => {
        const table = summary.sampleTable(liveSample());
        expect(table).toEqual({
            origin: 'datastore', read_at: '2026-12-05T06:07:00.000Z', rows: 13456, columns_total: 12,
            columns: [
                { id: 'STREET_NAME', label: 'Street name', type: 'text', role: null },
                { id: 'EST_COST', label: 'EST_COST', type: 'number', role: null },
                { id: 'ISSUED', label: 'Issued', type: 'datetime', role: null }
            ],
            shape: null, preview: [['KING ST W', '120000.5', '2024-01-02T00:00:00'], [null, '5', '2024-02-01']], charts: null
        });
        // A file's sample says nothing of the whole table; nor does a sample without columns.
        expect(summary.sampleTable(liveSample({ origin: 'file' }))).toBeNull();
        expect(summary.sampleTable(liveSample({ fields: [] }))).toBeNull();
        // A field the sample cannot name is left out, and the cells stay under their own columns.
        const gappy = summary.sampleTable(liveSample({ fields: [{ id: '' }, { id: 'a', type: 'text' }, { id: 'b', type: 'int4' }], records: [['x', '1', '2']] }));
        expect(gappy.columns.map(column => column.id)).toEqual(['a', 'b']);
        expect(gappy.preview).toEqual([['1', '2']]);
        // The column count is never below the columns listed, and a bad total is no total.
        expect(summary.sampleTable(liveSample({ columns_total: 1, upstream_total: 'many' }))).toMatchObject({ columns_total: 3, rows: null });
    });

    test('keeps at most twenty columns and a preview of five rows by eight columns, cells cut short', () => {
        const fields = Array.from({ length: 30 }, (_, index) => ({ id: 'c' + index, label: 'Column ' + index, type: 'text' }));
        const records = Array.from({ length: 10 }, () => fields.map(() => 'x'.repeat(300)));
        const table = summary.sampleTable(liveSample({ fields, records, columns_total: 45 }));
        expect(table.columns).toHaveLength(20);
        expect(table.columns_total).toBe(45);
        expect(table.preview).toHaveLength(5);
        expect(table.preview[0]).toHaveLength(8);
        expect(Array.from(table.preview[0][0])).toHaveLength(80);
        expect(table.preview[0][0].endsWith('…')).toBe(true);
    });

    test('reads a prepared copy with what the chart engine made of it', () => {
        const analysis = { model: { shape: 'records', columns: [{ id: 'province', role: 'category' }, { id: 'amount', role: 'measure' }, { id: 'x', role: 'DROP TABLE' }] },
            charts: [chart({ id: 'caution', notes: [{ code: 'x', level: 'caution' }] }), chart({ id: 'floor', y: { agg: 'sum', lower_bound: true } }), chart()] };
        const table = summary.preparedTable({
            columns: [{ id: '_id', type: 'INTEGER' }, { id: 'province', original_label: 'Province', type: 'TEXT' }, { id: 'amount', type: 'NUMERIC' }, { id: 'x', type: 'TEXT' }],
            rowCount: '120', preparedAt: '2026-09-01T00:00:00Z',
            sample: { fields: [{ id: 'amount' }, { id: 'x' }, { id: 'province' }], records: [['5', null, 'Ontario']] },
            analyses: { en: analysis, fr: null }
        });
        expect(table).toMatchObject({
            origin: 'prepared', read_at: '2026-09-01T00:00:00.000Z', rows: 120, columns_total: 3, shape: 'records',
            columns: [
                { id: 'province', label: 'Province', type: 'text', role: 'category' },
                { id: 'amount', label: 'amount', type: 'number', role: 'measure' },
                { id: 'x', label: 'x', type: 'text', role: null }
            ],
            // Matched by column id, whatever the order of the first page's fields.
            preview: [['Ontario', '5', null]]
        });
        expect(table.charts.en.id).toBe('c1');
        expect(table.charts.fr).toBeNull();
        expect(summary.preparedTable({ columns: [{ id: '_id' }] })).toBeNull();
        // A first page that does not hold every listed column is no preview.
        expect(summary.preparedTable({ columns: [{ id: 'a' }, { id: 'b' }], sample: { fields: [{ id: 'a' }], records: [['1']] } }).preview).toBeNull();
        // Without the engine's reading: the recorded columns alone.
        expect(summary.preparedTable({ columns: [{ id: 'a', type: 'DATE' }], rowCount: 7 })).toMatchObject({ shape: null, charts: null, preview: null, rows: 7 });
    });

    test('shows only a chart that suits a card, needs no caution and fits the section', () => {
        expect(summary.summaryChart({ charts: [chart({ fit: { card: false } })] })).toBeNull();
        expect(summary.summaryChart({ charts: [chart({ kind: 'scatter' })] })).toBeNull();
        expect(summary.summaryChart({ charts: [chart({ points: Array.from({ length: 61 }, (_, i) => ({ label: 'g' + i, value: i })) })] })).toBeNull();
        expect(summary.summaryChart({ charts: [chart({ points: [{ label: 'g', value: 1 }, { label: 'x'.repeat(20000), value: 2 }] })] })).toBeNull();
        expect(summary.summaryChart(null)).toBeNull();
    });

    test('takes the publisher\'s stated span, but not its placeholders', () => {
        expect(summary.coverageOf('2011-01-01 00:00:00', '2025-12-31 00:00:00', NOW)).toEqual({ start: '2011-01-01', end: '2025-12-31' });
        expect(summary.coverageOf('2018-04-01', '2023-03-31', NOW)).toEqual({ start: '2018-04-01', end: '2023-03-31' });
        expect(summary.coverageOf('2011-01-01', '2100-01-01', NOW)).toEqual({ start: '2011-01-01', end: null });
        expect(summary.coverageOf('2011-01-01', null, NOW)).toEqual({ start: '2011-01-01', end: null });
        expect(summary.coverageOf('2011-01-01', '2031-12-31', NOW)).toEqual({ start: '2011-01-01', end: '2031-12-31' });
        expect(summary.coverageOf('0001-01-01 00:00:00', null, NOW)).toBeNull();
        expect(summary.coverageOf('1900-01-01', '2100-01-01', NOW)).toBeNull();
        expect(summary.coverageOf('1900-01-01', null, NOW)).toBeNull();
        expect(summary.coverageOf('1900-01-01', '2010-12-31', NOW)).toEqual({ start: '1900-01-01', end: '2010-12-31' });
        expect(summary.coverageOf('2030-01-01', null, NOW)).toBeNull();
        expect(summary.coverageOf('2020-01-01', '2019-12-31', NOW)).toBeNull();
        expect(summary.coverageOf('2021-02-30', null, NOW)).toBeNull();
        expect(summary.coverageOf('soon', null, NOW)).toBeNull();
        expect(summary.coverageOf(null, '2020-01-01', NOW)).toBeNull();
    });

    test('words only the update frequencies it knows', () => {
        expect(['P1Y', 'P0.5M', 'as_needed', 'not_planned', ' P1M ', 'unknown', 'P4Y', '', null].map(summary.frequencyOf))
            .toEqual(['P1Y', 'P0.5M', 'as_needed', 'not_planned', 'P1M', null, null, null, null]);
    });

    test('builds a summary only when it has something to say, and keeps it bounded', () => {
        expect(summary.buildSummary({})).toBeNull();
        // A table part needs the file it describes.
        expect(summary.buildSummary({ table: summary.sampleTable(liveSample()) })).toBeNull();
        const built = summary.buildSummary({ resource: { id: 'r1', title: { en: 'Permits' } }, table: summary.sampleTable(liveSample()),
            coverage: { start: '2011-01-01', end: null }, frequency: 'P1Y', onlyTable: true });
        expect(built).toMatchObject({ version: 1, resource: { id: 'r1', title: { en: 'Permits', fr: '' } }, only_table: true, frequency: 'P1Y' });
        expect(summary.buildSummary({ coverage: { start: '2011-01-01', end: null }, onlyTable: true })).toMatchObject({ table: null, only_table: false });
        const huge = { ...summary.sampleTable(liveSample()), preview: Array.from({ length: 5 }, () => Array.from({ length: 8 }, () => 'x'.repeat(2000))),
            charts: { en: chart({ points: Array.from({ length: 60 }, (_, i) => ({ label: 'x'.repeat(250) + i, value: i })) }), fr: null } };
        const bounded = summary.buildSummary({ resource: { id: 'r1', title: { en: 'Permits' } }, table: huge });
        expect(Buffer.byteLength(JSON.stringify(bounded))).toBeLessThanOrEqual(summary.SUMMARY_BYTES);
        expect(bounded.table.charts).toBeNull();
    });

    test('gives structured data the stated span and, for a dataset of one table, its columns', () => {
        expect(summary.temporalCoverage({ start: '2011-01-01', end: '2025-12-31' })).toBe('2011-01-01/2025-12-31');
        expect(summary.temporalCoverage({ start: '2011-01-01', end: null })).toBe('2011-01-01/..');
        expect(summary.temporalCoverage(null)).toBeNull();
        const built = summary.buildSummary({ resource: { id: 'r1', title: { en: 'Permits' } }, table: summary.sampleTable(liveSample()), onlyTable: true });
        expect(summary.variableMeasured(built)).toEqual(['Street name', 'EST_COST', 'Issued']);
        expect(summary.variableMeasured({ ...built, only_table: false })).toBeNull();
        expect(summary.variableMeasured(null)).toBeNull();
    });
});

describe('the words of a summary', () => {
    test.each(FIXTURES.map(fixture => [fixture.name, fixture]))('says the same sentences as the application: %s', (_name, fixture) => {
        expect(summary.summarySentences(fixture.summary)).toEqual(fixture.en);
    });

    test('uses the application\'s English strings for every key it says', () => {
        const client = fs.readFileSync(path.join(__dirname, '../../client/src/i18n.jsx'), 'utf8');
        const english = client.slice(client.indexOf('  en: {'), client.indexOf('  fr: {'));
        // A key's English string, in either quoting style of the dictionary.
        const value = key => {
            const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const double = new RegExp('^    "' + escaped + '": "((?:[^"\\\\]|\\\\.)*)",?$', 'm').exec(english);
            if (double) return JSON.parse('"' + double[1] + '"');
            const single = new RegExp("^    '" + escaped + "': '((?:[^'\\\\]|\\\\.)*)',?$", 'm').exec(english);
            return single ? single[1].replace(/\\'/g, "'") : undefined;
        };
        for (const [key, text] of Object.entries(summary.TEXT)) expect([key, value(key)]).toEqual([key, text]);
    });

    test('names the columns shown and the table\'s chart as the Chart tab does', () => {
        const table = summary.sampleTable(liveSample());
        expect(summary.columnsCaption(table)).toBe('The first 3 of its 12 columns');
        expect(summary.columnsCaption({ ...table, columns_total: 3 })).toBe('Its columns');
        expect([summary.typeText('number'), summary.typeText(null), summary.typeText('weird')]).toEqual(['Number', 'Not recorded', 'Not recorded']);
        expect([summary.roleText('measure'), summary.roleText('mystery'), summary.roleText(null)]).toEqual(['Numbers', null, null]);
        expect(summary.chartTitle(chart())).toBe('Records by Province name');
        expect(summary.chartSubtitle(chart())).toBe('3 groups');
        expect(summary.chartSubtitle(chart({ scope: { complete: false, groups_total: 40, groups_shown: 12 } }))).toBe('Largest 12 of 40 groups');
        const line = chart({ kind: 'line', x: { type: 'time', grain: 'year', label: 'Year' }, y: { agg: 'sum', label: 'net_income', unit: '$' },
            points: [{ start: '2020-01-01', value: 1500.456 }, { start: '2021-01-01', value: 250000 }], time: { first: '2020-01-01', last: '2021-01-01', grain: 'year' } });
        expect(summary.chartTitle(line)).toBe('Net income over time');
        expect(summary.chartSubtitle(line)).toBe('2020 – 2021 · $');
        expect(line.points.map(point => summary.chartPoint(point, line))).toEqual([{ label: '2020', value: '1,500.46' }, { label: '2021', value: '250K' }]);
        expect(summary.chartPoint({ blank: true, value: 3 }, chart())).toEqual({ label: 'Not recorded', value: '3' });
        // A period with no figure keeps its place, empty, as the application lists it.
        const gap = { ...line, points: [{ start: '2020-01-01', value: 1 }, { start: '2022-01-01', value: 3 }],
            time: { first: '2020-01-01', last: '2022-01-01', grain: 'year', missing: ['2021-01-01'] } };
        expect(summary.chartTableRows(gap)).toEqual([['2020', '1'], ['2021', null], ['2022', '3']]);
        expect(summary.chartTableRows(chart())).toEqual([['Ontario', '1,234'], ['Quebec', '987'], ['Not recorded', '3']]);
        // An axis without a name is headed by what its rows are.
        expect(summary.chartAxisHeading(chart())).toBe('Province name');
        expect(summary.chartAxisHeading({ ...line, x: { type: 'time', wide: 'g1', label: null } })).toBe('Period');
        expect(summary.chartAxisHeading(chart({ x: { type: 'category', label: '' } }))).toBe('Group');
    });
});

describe('the section of a page\'s HTML', () => {
    const built = (overrides = {}) => summary.buildSummary({ resource: { id: 'r/1', title: { en: 'Permits <active>', fr: '' } },
        table: summary.sampleTable(liveSample()), coverage: { start: '2011-01-01', end: '2025-12-31' }, frequency: 'P1Y', ...overrides });

    test('says what the table holds, escaped, with its columns and types', () => {
        const html = renderDataSummary(built());
        expect(html.startsWith('<section data-cq-summary="datastore"><h2>What’s in this data</h2>')).toBe(true);
        expect(html).toContain('<p>When CanQuery read it on 2026-12-05, the publisher’s live table had 13,456 rows and 12 columns. ' +
            'The publisher says the data covers 2011 to 2025. Update frequency stated by the publisher: yearly.</p>');
        expect(html).toContain('<caption>The first 3 of its 12 columns</caption>');
        expect(html).toContain('<tr><th scope="row">Street name</th><td>Text</td></tr>');
        // A resource page shows the table itself: neither the file link nor the first rows.
        expect(html).not.toContain('Its first rows');
        expect(html).not.toContain('From the file');
    });

    test('names the file and shows its first rows on a dataset page', () => {
        const html = renderDataSummary(built(), { dataset: true });
        expect(html).toContain('<p>From the file: <a href="/resources/r%2F1">Permits &lt;active&gt;</a></p>');
        expect(html).toContain('<h3>Its first rows</h3>');
        expect(html).toContain('<td>KING ST W</td><td>120000.5</td>');
    });

    test('lists a chart\'s points and what the engine read each column as', () => {
        const table = summary.preparedTable({ columns: [{ id: 'province', original_label: 'Province', type: 'TEXT' }, { id: 'amount', type: 'NUMERIC' }], rowCount: 5, preparedAt: '2026-09-01T00:00:00Z',
            analyses: { en: { model: { shape: 'records', columns: [{ id: 'province', role: 'category' }] }, charts: [chart({ points: [{ label: '<b>On</b>', value: 1234 }, { label: 'Qc', value: 9 }] })] } } });
        const html = renderDataSummary(summary.buildSummary({ resource: { id: 'r1', title: { en: 'x' } }, table }));
        expect(html).toContain('<section data-cq-summary="prepared">');
        expect(html).toContain('CanQuery reads it as a table of records, one per row.');
        expect(html).toContain('<th scope="col">Read as</th>');
        expect(html).toContain('<tr><th scope="row">Province</th><td>Text</td><td>Groups</td></tr>');
        expect(html).toContain('<figure data-cq-summary-chart="bars"><figcaption>A chart CanQuery drew from the whole table: <strong>Records by Province name</strong> · 3 groups</figcaption>');
        expect(html).toContain('<tr><th scope="row">&lt;b&gt;On&lt;/b&gt;</th><td>1,234</td></tr>');
    });

    test('never breaks a page: a summary it cannot render is left out', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const broken = { ...built(), table: { ...built().table, charts: { en: { kind: 'bars', x: null, y: { agg: 'count' }, points: [] }, fr: null } } };
        expect(renderDataSummary(broken)).toBe('');
        expect(renderDataSummary(broken)).toBe('');
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });

    test('says only the publisher\'s span when that is all there is, and nothing for no summary', () => {
        expect(renderDataSummary(summary.buildSummary({ coverage: { start: '2024-01-01', end: '2024-12-31' } })))
            .toBe('<section data-cq-summary="record"><h2>What’s in this data</h2><p>The publisher says the data covers the year 2024.</p></section>');
        expect(renderDataSummary(null)).toBe('');
    });

    test('stays within its budget by dropping the chart, then the first rows, then the columns', () => {
        const long = 'x'.repeat(118);
        const columns = Array.from({ length: 20 }, (_, i) => ({ id: 'c' + i, label: long + i, type: 'text', role: null }));
        const table = { origin: 'datastore', read_at: null, rows: 1, columns_total: 20, columns, shape: null,
            preview: Array.from({ length: 5 }, () => Array.from({ length: 8 }, () => 'y'.repeat(79))),
            charts: { en: chart({ points: Array.from({ length: 60 }, (_, i) => ({ label: 'z'.repeat(300) + i, value: i })) }), fr: null } };
        const html = renderDataSummary({ version: 1, resource: { id: 'r1', title: { en: 'x' } }, table, coverage: null, frequency: null, only_table: false }, { dataset: true });
        expect(Buffer.byteLength(html)).toBeLessThanOrEqual(SECTION_BYTES);
        expect(html).not.toContain('<figure');
        expect(html).toContain('<caption>Its columns, all recorded as text</caption>');
    });

    test('names a type once when every column the portal records has it', () => {
        const fields = ['a', 'b', 'c'].map(id => ({ id, label: id.toUpperCase(), type: 'TEXT' }));
        const table = summary.sampleTable(liveSample({ fields, records: [['1', '2', '3']], columns_total: 30 }));
        expect(summary.uniformType(table)).toBe('text');
        expect(summary.columnsCaption(table)).toBe('The first 3 of its 30 columns, all recorded as text');
        expect(summary.columnsCaption({ ...table, columns_total: 3 })).toBe('Its columns, all recorded as text');
        const html = renderDataSummary(summary.buildSummary({ resource: { id: 'r1', title: { en: 'x' } }, table }));
        expect(html).toContain('<thead><tr><th scope="col">Column</th></tr></thead><tbody><tr><th scope="row">A</th></tr>');
        expect(html).not.toContain('Recorded type');
        // Types not recorded are no type to name.
        expect(summary.uniformType({ columns: [{ type: null }, { type: null }] })).toBeNull();
        expect(summary.uniformType({ columns: [{ type: 'text' }, { type: 'number' }] })).toBeNull();
    });
});
