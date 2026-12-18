import { describe, beforeEach, afterEach, vi, expect, test } from 'vitest';
import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate, useLocation } from 'react-router-dom';
import ResourcePage from './ResourcePage.jsx';
import ChartPanel from '../components/ChartPanel.jsx';
import { LangProvider } from '../i18n.jsx';

vi.mock('../api/catalog.js', () => ({
  fetchBlog: vi.fn(() => Promise.resolve({ data: [] })),
  fetchResourceSummary: vi.fn(() => Promise.resolve(null)),
  fetchResource: vi.fn(),
  queryResource: vi.fn(),
  fetchResourcePreview: vi.fn(),
  fetchResourceRows: vi.fn(),
  prepareResource: vi.fn(),
  recordResourceActivity: vi.fn(() => Promise.resolve()),
  fetchJob: vi.fn(),
}));
vi.mock('../components/MapPanel.jsx', () => ({
  default: ({ resourceId }) => <div>live-map-{resourceId}</div>,
}));
// The hosted service may ask for an account before a table search; these tests
// answer for it (allowed unless a test says otherwise), also in the private build.
vi.mock('../utils/queryGate.js', () => ({ allowQuery: vi.fn(() => true) }));
// The hosted service may offer to watch a table's search; these tests stand in
// for it, also in the private build, and show what the page hands it.
vi.mock('../components/WatchTableSlot.jsx', () => ({
  default: ({ resourceId, q, filters, total }) => <output data-testid="watch-slot">{JSON.stringify({ resourceId, q, filters, total })}</output>,
}));
vi.mock('../components/ChartPanel.jsx', async () => {
  // Like the real panel, it tells the Chart tab's loading card when its profile is in.
  const { useChartLoadReport } = await import('../hooks/useChartLoadReport.js');
  function ChartPanelStub({ resourceId, fields, queryMode, snapshot }) {
    useChartLoadReport('profile', 'settled');
    return <div data-testid="chart" data-fields={JSON.stringify(fields)} data-mode={queryMode} data-snapshot={snapshot}>chart-{resourceId}</div>;
  }
  ChartPanelStub.preload = vi.fn(() => Promise.resolve());
  return { default: ChartPanelStub };
});
import { prepareResource, fetchJob, fetchResource, queryResource, recordResourceActivity, fetchResourcePreview, fetchResourceRows, fetchResourceSummary } from '../api/catalog.js';
import { clearLocalTables } from '../hooks/useLocalTable.js';
import { ApiError, NotIngestedError } from '../api/client.js';
import * as rowPageCache from '../utils/rowPageCache.js';
import { clearResourceHints, rememberResource } from '../utils/resourceHints.js';
import { markEngaged } from '../utils/engagement.js';
import { allowQuery } from '../utils/queryGate.js';
import { clearDataSummaries } from '../hooks/useDataSummary.js';

// These visits have a person on the page; ResourcePage.engagement.test.jsx has none.
markEngaged();

const SNAPSHOT_1 = 'cqs1_' + '1'.repeat(64);
const SNAPSHOT_2 = 'cqs1_' + '2'.repeat(64);
const pageEnvelope = (id, offset = 0, total = 200) => ({
  data: {
    fields: [{ id: '_id', type: 'int' }, { id: 'name', type: 'TEXT' }],
    records: [{ _id: offset + 1, name: `row-${id}-${offset}` }],
    total,
  },
  meta: { query_mode: 'ingested', snapshot: { id: SNAPSHOT_1 } },
});
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function resourceEnvelope(id) {
  return {
    data: {
      id,
      name: { en: `Resource ${id}`, fr: `Ressource ${id}` },
      dataset: {
        id: `dataset-id-${id}`,
        name: `dataset-slug-${id}`,
        title: { en: `Dataset ${id}`, fr: `Jeu de données ${id}` }
      },
      query_mode: 'ingested',
      format: 'CSV',
      url: `https://example.test/${id}.csv`,
    },
  };
}

function Navigation() {
  const navigate = useNavigate();
  return <button onClick={() => navigate('/resources/b')}>Open resource B</button>;
}

function ResourceHistoryNavigation() {
  const navigate = useNavigate();
  const location = useLocation();
  return <>
    <button onClick={() => navigate('/resources/a?q=second&sort=name%20desc&page=2')}>Open another resource view</button>
    <button onClick={() => navigate(-1)}>History back</button>
    <output aria-label="Current resource URL">{location.search}</output>
  </>;
}

beforeEach(() => {
  vi.clearAllMocks();
  clearDataSummaries();
  allowQuery.mockImplementation(() => true);
  localStorage.clear();
  rowPageCache.clear();
  // Prefetching is exercised explicitly; elsewhere it would make call counts timing-dependent.
  rowPageCache.pausePrefetch(60 * 1000);
  clearResourceHints();
  clearLocalTables();
  fetchResourcePreview.mockRejectedValue(new Error('no preview in this test'));
  // The in-browser table is exercised explicitly; elsewhere the server pages every table.
  fetchResourceRows.mockRejectedValue(new ApiError('too large', 413, { code: 'TABLE_TOO_LARGE' }));
  fetchResource.mockImplementation((id) => Promise.resolve(resourceEnvelope(id)));
  queryResource.mockImplementation((id) => Promise.resolve({
    data: {
      fields: [{ id: '_id', type: 'int' }, { id: 'name', type: 'TEXT' }],
      records: [{ _id: 1, name: `row-${id}` }],
      total: 200,
    },
    meta: { query_mode: 'ingested' },
  }));
});

describe('reviewed maps', () => {
  const localized = text => ({ en: text, fr: 'FR ' + text });
  function visit(search, lang = 'en') {
    localStorage.setItem('cq-lang', lang);
    const resource = resourceEnvelope('a');
    resource.data.map = { available: true, provider: 'arcgis', extent: null };
    resource.data.presentation = {
      title: localized('City map'), summary: localized('Find a permit'),
      map_guide: { directions: localized('Select the point'), coverage: localized('Recent permits'),
        reviewed: '2026-12-15', fields: [{ name: 'PERMIT_NUMBER', description: localized('Permit identifier') }] }
    };
    fetchResource.mockResolvedValue(resource);
    render(<LangProvider><MemoryRouter initialEntries={['/resources/a' + search]}>
      <ResourceHistoryNavigation />
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter></LangProvider>);
  }

  test.each(['en', 'fr'])('a canonical %s visit opens the interactive map without table work', async lang => {
    visit('?from=city', lang);
    expect(await screen.findByText('live-map-a')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: localized('City map')[lang], level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: lang === 'en' ? 'How to read this map' : 'Comment lire cette carte' })).toBeInTheDocument();
    for (const text of ['Find a permit', 'Select the point', 'Recent permits', 'Permit identifier']) {
      expect(screen.getByText(localized(text)[lang])).toBeVisible();
    }
    expect(screen.getByText('PERMIT_NUMBER')).toBeVisible();
    expect(screen.getByLabelText('Current resource URL').textContent).toBe('?from=city');
    expect(queryResource).not.toHaveBeenCalled();
    expect(fetchResourcePreview).not.toHaveBeenCalled();
    expect(fetchResourceRows).not.toHaveBeenCalled();
    expect(prepareResource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(await screen.findByText('row-a')).toBeInTheDocument();
    expect(screen.getByLabelText('Current resource URL').textContent).toBe('?from=city&view=table');
    const map = screen.getByRole('button', { name: lang === 'fr' ? 'Carte' : 'Map' });
    map.scrollIntoView = vi.fn();
    fireEvent.click(screen.getByRole('button', { name: lang === 'fr' ? 'Ouvrir la carte' : 'Open map' }));
    await waitFor(() => expect(map).toHaveFocus());
    expect(map.scrollIntoView).toHaveBeenCalled();
    expect(screen.getByLabelText('Current resource URL').textContent).toBe('?from=city');
  });

  test.each(['?view=table', '?q=permit', '?sort=name', '?page=2', '?cf=%7B%22name%22%3A%22a%22%7D'])(
    'a table link %s on a map still opens the table', async search => {
      visit(search);
      expect(await screen.findByText('row-a')).toBeInTheDocument();
      expect(screen.queryByText('live-map-a')).toBeNull();
      expect(screen.getByLabelText('Current resource URL').textContent).toBe(search);
    });

  test('an explicit chart link still opens a chart', async () => {
    visit('?view=chart');
    expect(await screen.findByTestId('chart')).toBeInTheDocument();
    expect(screen.queryByText('live-map-a')).toBeNull();
  });
});

describe('ResourcePage navigation', () => {
  test('a ready chart uses metadata without a row query and Table loads the selected page', async () => {
    fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data,
      ingestion: { ingested_at: '2026-09-01', fields: [{ id: 'name', type: 'TEXT' }] } } });
    render(<MemoryRouter initialEntries={['/resources/a?view=chart&page=2&sort=name']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByTestId('chart')).toHaveAttribute('data-fields', '[{"id":"name","type":"TEXT"}]');
    expect(queryResource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(await screen.findByText('row-a')).toBeInTheDocument();
    expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ offset: 100, sort: 'name' }), expect.any(Object));
  });

  test('a failed Table query does not prevent a ready Chart from rendering', async () => {
    queryResource.mockRejectedValue(new Error('Row query unavailable'));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('Row query unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
    expect(await screen.findByTestId('chart')).toHaveAttribute('data-mode', 'ingested');
    expect(screen.queryByText('Row query unavailable')).toBeNull();
  });

  test('Chart does not display a prior Table total or its row export', async () => {
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a');
    expect(screen.getByRole('link', { name: 'Download CSV (filtered)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
    await screen.findByTestId('chart');
    expect(screen.queryByRole('link', { name: 'Download CSV (filtered)' })).toBeNull();
    expect(screen.queryByText('200 rows')).toBeNull();
    expect(queryResource).toHaveBeenCalledTimes(1);
  });

  test('a legacy field link is reconciled before its first query', async () => {
    fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data,
      ingestion: { fields: [{ id: 'code', type: 'TEXT', legacy_ids: ['old_code'] }] } } });
    render(<MemoryRouter initialEntries={['/resources/a?cf=' + encodeURIComponent(JSON.stringify({ old_code: '=0012' })) + '&sort=old_code%20desc']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a');
    expect(queryResource).toHaveBeenCalled();
    for (const [, options] of queryResource.mock.calls) {
      expect(options.sort).toBe('code desc');
      expect(options.filters).toEqual({ code: { op: 'eq', value: '0012' } });
    }
  });
  test('uses the contextual publisher download title for the heading and breadcrumb', async () => {
    const resource = resourceEnvelope('a');
    resource.data.name.en = 'Download EDI through HTTP';
    resource.data.presentation = { title: { en: 'Southern Cordillera site ten911 (EDI)' } };
    fetchResource.mockResolvedValue(resource);
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    const label = resource.data.presentation.title.en;
    expect(await screen.findByRole('heading', { name: label, level: 1 })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByText(label))
      .toHaveAttribute('aria-current', 'page');
  });
  test('initial metadata loading reserves the explorer without showing controls or starting work', async () => {
    let resolveMetadata;
    fetchResource.mockImplementation(() => new Promise(resolve => { resolveMetadata = resolve; }));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(screen.getByRole('status', { name: 'Loading the data...' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByPlaceholderText('Full-text search in this table...')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chart' })).toBeNull();
    expect(queryResource).not.toHaveBeenCalled();
    expect(prepareResource).not.toHaveBeenCalled();
    expect(recordResourceActivity).not.toHaveBeenCalled();
    await act(async () => resolveMetadata(resourceEnvelope('a')));
    expect(await screen.findByText('row-a')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Full-text search in this table...')).toBeInTheDocument();
  });

  test.each(['en', 'fr'].flatMap(lang => ['table', 'chart'].map(view => ({ lang, view }))))(
    'a $lang download-only $view visit uses metadata without querying or preparing', async ({ lang, view }) => {
      localStorage.setItem('cq-lang', lang);
      fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data,
        query_mode: 'file-only', format: 'PDF', preparation: { supported: false } } });
      render(<LangProvider><MemoryRouter initialEntries={['/resources/a?view=' + view]}>
        <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
      </MemoryRouter></LangProvider>);
      const link = await screen.findByRole('link', { name: lang === 'fr' ? 'Téléchargez-le ici' : 'Download it here' });
      expect(link).toHaveAttribute('href', 'https://example.test/a.csv');
      expect(queryResource).not.toHaveBeenCalled();
      expect(prepareResource).not.toHaveBeenCalled();
      expect(recordResourceActivity).not.toHaveBeenCalled();
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByRole('status', { name: /Loading|Chargement/ })).toBeNull();
    }
  );

  test('a download-only resource can still switch between its map and original file', async () => {
    fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data,
      query_mode: 'file-only', preparation: { supported: false },
      map: { available: true, extent: [-79, 43, -78, 44] } } });
    render(<MemoryRouter initialEntries={['/resources/a?view=map']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('live-map-a')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
    expect(await screen.findByRole('link', { name: 'Download it here' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    expect(await screen.findByText('live-map-a')).toBeInTheDocument();
    expect(queryResource).not.toHaveBeenCalled();
    expect(prepareResource).not.toHaveBeenCalled();
  });

  test('unsupported live-filter deep links explain the limitation and can return to live rows', async () => {
    fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data, query_mode: 'datastore', preparation: { supported: false, enabled: true } } });
    queryResource.mockResolvedValue({ data: { fields: [{ id: 'name', type: 'TEXT' }], records: [{ name: 'live-row' }], total: 1 }, meta: { query_mode: 'datastore' } });
    const filters = encodeURIComponent(JSON.stringify({ name: 'Ottawa' }));
    render(<MemoryRouter initialEntries={['/resources/a?cf=' + filters]}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByRole('heading', { name: 'Resource a' });
    expect(await screen.findByText('Precise per-column filtering is not available for this dataset. Use the full-text search box above.')).toBeInTheDocument();
    expect(screen.queryByText('Querying')).toBeNull();
    expect(queryResource).not.toHaveBeenCalled();
    expect(prepareResource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Clear column filters' }));
    expect(await screen.findByText('live-row')).toBeInTheDocument();
    expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ filters: undefined }), expect.any(Object));
  });

  test('live rows never offer a CSV export with incompatible pending filters', async () => {
    fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data, query_mode: 'datastore', preparation: { supported: false, enabled: true } } });
    queryResource.mockResolvedValue({ data: { fields: [{ id: 'name', type: 'TEXT' }], records: [{ name: 'live-row' }], total: 1 }, meta: { query_mode: 'datastore' } });
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('live-row');
    expect(screen.getByRole('link', { name: 'Download CSV (filtered)' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: /name.*filter/ }), { target: { value: '>2' } });
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Download CSV (filtered)' })).toBeNull());
    expect(screen.getByText('live-row')).toBeInTheDocument();
    expect(screen.getByText('Showing the previous live results. The current search and column filters are not applied.')).toBeInTheDocument();
  });
  test('a small live table answers a contains filter in the browser, with no preparation', async () => {
    const fields = [{ id: '_id', type: 'int' }, { id: 'name', type: 'text' }];
    fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data, query_mode: 'datastore', preparation: { supported: true, enabled: true } } });
    queryResource.mockResolvedValue({ data: { fields, records: [{ _id: 1, name: 'live-ottawa' }, { _id: 2, name: 'live-hull' }], total: 2 }, meta: { query_mode: 'datastore' } });
    fetchResourceRows.mockResolvedValue({ data: { fields, rows: [[1, 'live-ottawa'], [2, 'live-hull']], total: 2, complete: true },
      meta: { origin: 'live', query_mode: 'datastore' } });
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('live-ottawa')).toBeInTheDocument();
    await waitFor(() => expect(fetchResourceRows).toHaveBeenCalledWith('a', expect.objectContaining({ snapshot: undefined })));
    fireEvent.change(screen.getByRole('textbox', { name: /name.*filter/ }), { target: { value: 'hull' } });
    await waitFor(() => expect(screen.queryByText('live-ottawa')).toBeNull());
    expect(screen.getByText('live-hull')).toBeInTheDocument();
    expect(screen.queryByText('Preparing precise filtering for this dataset...')).toBeNull();
    expect(prepareResource).not.toHaveBeenCalled();
    expect(queryResource).toHaveBeenCalledTimes(1);
    // What is on screen is what downloads: the export is built in the browser.
    expect(screen.getByRole('button', { name: 'Download CSV (filtered)' })).toBeInTheDocument();
  });

  test('a filter a held live table cannot read (a range on a text column) prepares the file, as before', async () => {
    // XLoader loads every column as text.
    const fields = [{ id: '_id', type: 'int' }, { id: 'year', type: 'text' }];
    fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data, query_mode: 'datastore', preparation: { supported: true, enabled: true } } });
    queryResource.mockResolvedValue({ data: { fields, records: [{ _id: 1, year: '2010' }, { _id: 2, year: '2020' }], total: 2 }, meta: { query_mode: 'datastore' } });
    fetchResourceRows.mockResolvedValue({ data: { fields, rows: [[1, '2010'], [2, '2020']], total: 2, complete: true },
      meta: { origin: 'live', query_mode: 'datastore' } });
    prepareResource.mockResolvedValue({ data: { id: 902, status: 'pending' } });
    fetchJob.mockImplementation(() => new Promise(() => {}));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('2010')).toBeInTheDocument();
    await waitFor(() => expect(fetchResourceRows).toHaveBeenCalled());
    fireEvent.change(screen.getByRole('textbox', { name: /year.*filter/ }), { target: { value: '>2015' } });
    expect(await screen.findByText('Preparing precise filtering for this dataset...')).toBeInTheDocument();
    await waitFor(() => expect(prepareResource).toHaveBeenCalledWith('a'));
    // The portal cannot export a range filter.
    expect(screen.queryByRole('link', { name: 'Download CSV (filtered)' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download CSV (filtered)' })).toBeNull();
  });

  test('a failed metadata read can be retried without reloading the browser', async () => {
    fetchResource.mockRejectedValueOnce(new Error('Metadata temporarily unavailable'));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Metadata temporarily unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('row-a')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test.each(['status desc', '_id desc'])('refresh preserves the valid sort %s', async sort => {
    const before = { ...resourceEnvelope('a').data,
      preparation: { supported: true, freshness: 'stale' },
      ingestion: { ingested_at: '2026-09-01', snapshot_id: SNAPSHOT_1, fields: [{ id: 'status desc', type: 'TEXT' }] } };
    const after = { ...before, preparation: { supported: true, freshness: 'current' },
      ingestion: { ...before.ingestion, ingested_at: '2026-09-02', snapshot_id: SNAPSHOT_2 } };
    fetchResource.mockResolvedValueOnce({ data: before }).mockResolvedValue({ data: after });
    prepareResource.mockResolvedValue({ data: { id: 778, status: 'pending' } });
    let finish;
    fetchJob.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<MemoryRouter initialEntries={['/resources/a?sort=' + encodeURIComponent(sort)]}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a');
    await waitFor(() => expect(fetchJob).toHaveBeenCalled());
    await act(async () => finish({ data: { id: 778, status: 'done' } }));
    await waitFor(() => expect(fetchResource).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ sort, snapshot: SNAPSHOT_2 }), expect.any(Object)));
    expect(queryResource).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('The updated file has different columns. Affected filters or sorting were cleared.')).toBeNull();
  });
  test('same-resource links and Back restore the URL search, sorting and page without refetching a seen page', async () => {
    queryResource.mockImplementation((id, { q, offset }) => Promise.resolve({
      ...pageEnvelope(id, offset), data: { ...pageEnvelope(id, offset).data, records: [{ _id: 1, name: `row-${id}-${q || ''}-${offset}` }] }
    }));
    render(<MemoryRouter initialEntries={['/resources/a?q=first&page=1']}>
      <ResourceHistoryNavigation />
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('row-a-first-50')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open another resource view' }));
    expect(await screen.findByText('row-a-second-100')).toBeInTheDocument();
    expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ q: 'second', sort: 'name desc', offset: 100 }), expect.any(Object));
    expect(screen.getByPlaceholderText('Full-text search in this table...')).toHaveValue('second');
    fireEvent.click(screen.getByRole('button', { name: 'History back' }));
    expect(await screen.findByText('row-a-first-50')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Full-text search in this table...')).toHaveValue('first');
    expect(screen.getByLabelText('Current resource URL')).toHaveTextContent('?q=first&page=1');
    expect(queryResource).toHaveBeenCalledTimes(2);
  });

  test('editing a query keeps input focus and uses its updated filters for export', async () => {
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a');
    const input = screen.getByPlaceholderText('Full-text search in this table...');
    input.focus();
    fireEvent.change(input, { target: { value: 'Ottawa' } });
    await waitFor(() => expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ q: 'Ottawa', offset: 0 }), expect.any(Object)));
    expect(input).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Download CSV (filtered)' }).getAttribute('href')).toContain('q=Ottawa');
    expect(screen.getByRole('link', { name: 'Download CSV (filtered)' })).toHaveAttribute('rel', 'nofollow');
    expect(screen.getByRole('link', { name: 'Download CSV (filtered)' })).toHaveAttribute('download');
  });
  test.each([
    ['en', 'Breadcrumb', 'Datasets', 'Dataset a', 'Resource a'],
    ['fr', 'Fil d’Ariane', 'Jeux de données', 'Jeu de données a', 'Ressource a'],
  ])('shows the localized %s resource hierarchy with its canonical dataset slug', async (
    lang, ariaLabel, rootLabel, datasetLabel, resourceLabel
  ) => {
    localStorage.setItem('cq-lang', lang);
    render(
      <LangProvider>
        <MemoryRouter initialEntries={['/resources/a']}>
          <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
        </MemoryRouter>
      </LangProvider>
    );

    const breadcrumb = await screen.findByRole('navigation', { name: ariaLabel });
    expect(within(breadcrumb).getByRole('link', { name: rootLabel })).toHaveAttribute('href', '/datasets');
    expect(within(breadcrumb).getByRole('link', { name: datasetLabel }))
      .toHaveAttribute('href', '/datasets/dataset-slug-a');
    expect(within(breadcrumb).getByText(resourceLabel)).toHaveAttribute('aria-current', 'page');
  });

  test('opens a live map without querying or loading the table first', async () => {
    fetchResource.mockResolvedValue({
      ...resourceEnvelope('a'),
      data: { ...resourceEnvelope('a').data, query_mode: 'ingestable', map: { available: true, extent: [-79, 43, -78, 44] } },
    });

    render(
      <MemoryRouter initialEntries={['/resources/a?view=map']}>
        <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('live-map-a')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Map', pressed: true })).toBeInTheDocument();
    expect(queryResource).not.toHaveBeenCalled();
    expect(prepareResource).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText('Full-text search in this table...')).not.toBeInTheDocument();
  });

  test('deep page links are clamped to the server offset ceiling', async () => {
    render(
      <MemoryRouter initialEntries={['/resources/a?page=999']}>
        <Routes>
          <Route path="/resources/:id" element={<ResourcePage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => expect(queryResource).toHaveBeenCalledWith('a', {
      q: undefined,
      filters: undefined,
      sort: undefined,
      limit: 50,
      offset: 10000,
    }, expect.objectContaining({ signal: expect.any(AbortSignal) })));
  });

  test('route id changes reset explorer state before querying the next resource', async () => {
    const oldFilters = encodeURIComponent(JSON.stringify({ name: 'old-filter' }));
    render(
      <MemoryRouter initialEntries={[`/resources/a?q=old-search&cf=${oldFilters}&sort=name%20desc&page=3`]}>
        <Navigation />
        <Routes>
          <Route path="/resources/:id" element={<ResourcePage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => expect(queryResource).toHaveBeenCalledWith('a', {
      q: 'old-search',
      filters: { name: { op: 'contains', value: 'old-filter' } },
      sort: 'name desc',
      limit: 50,
      offset: 150,
    }, expect.objectContaining({ signal: expect.any(AbortSignal) })));

    fireEvent.click(screen.getByRole('button', { name: 'Open resource B' }));

    await screen.findByRole('heading', { name: 'Resource b' });
    await waitFor(() => expect(queryResource).toHaveBeenCalledWith('b', {
      q: undefined,
      filters: undefined,
      sort: undefined,
      limit: 50,
      offset: 0,
    }, expect.objectContaining({ signal: expect.any(AbortSignal) })));
    expect(screen.getByPlaceholderText('Full-text search in this table...')).toHaveValue('');
    expect(screen.getByText('row-b')).toBeInTheDocument();
  });

  test('an already-loaded enqueue response refreshes without persisting or polling a null job', async () => {
    fetchResource.mockResolvedValueOnce({ data: { ...resourceEnvelope('a').data, query_mode: 'ingestable', preparation: { supported: true, enabled: true, freshness: 'unprepared' } } });
    prepareResource.mockResolvedValue({
      data: { id: null, resource_id: 'a', status: 'done', already_loaded: true, row_count: 200 },
    });

    render(
      <MemoryRouter initialEntries={['/resources/a']}>
        <Routes>
          <Route path="/resources/:id" element={<ResourcePage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => expect(prepareResource).toHaveBeenCalledWith('a'));
    expect(screen.queryByRole('button', { name: 'Load this resource' })).toBeNull();

    await waitFor(() => expect(queryResource).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('row-a')).toBeInTheDocument();
    expect(fetchResource).toHaveBeenCalledTimes(2);
    expect(fetchJob).not.toHaveBeenCalled();
    expect(localStorage.getItem('cq-unlock-job-a')).toBeNull();
  });

  test('a refreshed schema clears removed filters and sorting while keeping the old copy usable', async () => {
    const before = { ...resourceEnvelope('a').data,
      preparation: { supported: true, freshness: 'stale' },
      ingestion: { ingested_at: '2026-09-01', fields: [{ id: 'name', type: 'TEXT' }] } };
    const after = { ...before, preparation: { supported: true, freshness: 'current' },
      ingestion: { ingested_at: '2026-09-01', fields: [{ id: 'province', type: 'TEXT' }] } };
    fetchResource.mockResolvedValueOnce({ data: before }).mockResolvedValue({ data: after });
    prepareResource.mockResolvedValue({ data: { id: 777, status: 'pending' } });
    let finish;
    fetchJob.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const filters = encodeURIComponent(JSON.stringify({ name: 'old-name' }));
    render(<MemoryRouter initialEntries={[`/resources/a?cf=${filters}&sort=name%20desc&page=1`]}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('row-a')).toBeInTheDocument();
    await waitFor(() => expect(fetchJob).toHaveBeenCalled());
    await act(async () => finish({ data: { id: 777, status: 'done' } }));
    expect(await screen.findByText('The updated file has different columns. Affected filters or sorting were cleared.')).toBeInTheDocument();
    await waitFor(() => expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({
      filters: undefined, sort: undefined, offset: 0, limit: 50
    }), expect.objectContaining({ signal: expect.any(AbortSignal) })));
    expect(prepareResource).toHaveBeenCalledTimes(1);
  });
});


describe('ResourcePage row cache', () => {
  const prepared = (snapshot = SNAPSHOT_1) => ({ data: { ...resourceEnvelope('a').data,
    ingestion: { ingested_at: '2026-09-01', snapshot_id: snapshot, row_count: 200, fields: [{ id: 'name', type: 'TEXT' }] } } });
  const visibility = (state) => Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });

  beforeEach(() => {
    queryResource.mockImplementation((id, { offset = 0 } = {}) => Promise.resolve(pageEnvelope(id, offset)));
  });

  test('an unseen page keeps the page on screen visible, not the last fetched one, while it loads', async () => {
    let finish;
    queryResource.mockImplementation((id, { offset = 0 } = {}) => offset === 150
      ? new Promise(resolve => { finish = resolve; })
      : Promise.resolve(pageEnvelope(id, offset)));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a-0');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('row-a-50');
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(screen.getByText('row-a-0')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Go to page' }), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await waitFor(() => expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ offset: 150 }), expect.any(Object)));
    expect(screen.getByText('row-a-0')).toBeInTheDocument();
    expect(screen.queryByText('row-a-50')).toBeNull();
    expect(screen.getByText('Page 4 / 4')).toBeInTheDocument();
    await act(async () => finish(pageEnvelope('a', 150)));
    expect(await screen.findByText('row-a-150')).toBeInTheDocument();
    expect(queryResource).toHaveBeenCalledTimes(3);
  });

  test('returning to a seen page or to the Table shows it without another request', async () => {
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a-0');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('row-a-50');
    expect(queryResource).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(screen.getByText('row-a-0')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
    await screen.findByTestId('chart');
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(screen.getByText('row-a-0')).toBeInTheDocument();
    expect(queryResource).toHaveBeenCalledTimes(2);
  });

  test('prefetches the page behind the current one and then shows it at once', async () => {
    rowPageCache.clear();
    fetchResource.mockResolvedValue(prepared());
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a-0');
    expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ offset: 0, snapshot: SNAPSHOT_1 }), expect.any(Object));
    await waitFor(() => expect(queryResource).toHaveBeenCalledTimes(2), { timeout: 1500 });
    expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ offset: 50, snapshot: SNAPSHOT_1 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }));
    await pause(20);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('row-a-50')).toBeInTheDocument();
    expect(screen.getByText('Page 2 / 4')).toBeInTheDocument();
    expect(queryResource).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(queryResource).toHaveBeenCalledTimes(3), { timeout: 1500 });
    expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ offset: 100 }), expect.any(Object));
  });

  test('does not prefetch in a hidden tab or for the last page', async () => {
    rowPageCache.clear();
    visibility('hidden');
    try {
      fetchResource.mockResolvedValue(prepared());
      render(<MemoryRouter initialEntries={['/resources/a']}>
        <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
      </MemoryRouter>);
      await screen.findByText('row-a-0');
      await pause(450);
      expect(queryResource).toHaveBeenCalledTimes(1);
    } finally {
      visibility('visible');
    }
    rowPageCache.clear();
    queryResource.mockImplementation((id, { offset = 0 } = {}) => Promise.resolve(pageEnvelope(id, offset, 60)));
    render(<MemoryRouter initialEntries={['/resources/a?page=1']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a-50');
    await pause(450);
    expect(queryResource).toHaveBeenCalledTimes(2);
  });

  test('stops prefetching after a rate limit', async () => {
    rowPageCache.clear();
    fetchResource.mockResolvedValue(prepared());
    queryResource.mockImplementation((id, { offset = 0 } = {}) => offset === 50 && queryResource.mock.calls.length === 2
      ? Promise.reject(new ApiError('Too many requests', 429, { retry_after: 30 }))
      : Promise.resolve(pageEnvelope(id, offset)));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a-0');
    await waitFor(() => expect(queryResource).toHaveBeenCalledTimes(2), { timeout: 1500 });
    await pause(20);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('row-a-50');
    expect(queryResource).toHaveBeenCalledTimes(3);
    await pause(450);
    expect(queryResource).toHaveBeenCalledTimes(3);
  });

  test('a replaced copy refreshes the metadata and refetches with its snapshot while the rows stay on screen', async () => {
    fetchResource.mockResolvedValueOnce(prepared(SNAPSHOT_1)).mockResolvedValue(prepared(SNAPSHOT_2));
    let finish;
    queryResource.mockImplementation((id, { offset = 0, snapshot } = {}) => {
      if (offset === 50 && snapshot === SNAPSHOT_1) {
        return Promise.reject(new NotIngestedError('The requested snapshot is no longer available', 409, { code: 'SNAPSHOT_UNAVAILABLE' }));
      }
      if (offset === 50) return new Promise(resolve => { finish = resolve; });
      return Promise.resolve(pageEnvelope(id, offset));
    });
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a-0');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(fetchResource).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ offset: 50, snapshot: SNAPSHOT_2 }), expect.any(Object)));
    expect(screen.getByText('row-a-0')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => finish({ ...pageEnvelope('a', 50), meta: { query_mode: 'ingested', snapshot: { id: SNAPSHOT_2 } } }));
    expect(await screen.findByText('row-a-50')).toBeInTheDocument();
    expect(queryResource).toHaveBeenCalledTimes(3);
  });

  test('a resource known to be prepared starts its rows with the metadata and never refetches them', async () => {
    rememberResource({ id: 'a', query_mode: 'ingested', ingestion: { snapshot_id: SNAPSHOT_1 } });
    let resolveMetadata;
    fetchResource.mockImplementation(() => new Promise(resolve => { resolveMetadata = resolve; }));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(screen.getByRole('status', { name: 'Loading the data...' })).toHaveAttribute('aria-busy', 'true');
    expect(queryResource).toHaveBeenCalledWith('a', expect.objectContaining({ offset: 0, limit: 50, snapshot: SNAPSHOT_1 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(prepareResource).not.toHaveBeenCalled();
    await act(async () => resolveMetadata(prepared()));
    expect(await screen.findByText('row-a-0')).toBeInTheDocument();
    expect(queryResource).toHaveBeenCalledTimes(1);
    expect(recordResourceActivity).toHaveBeenCalled();
  });

  test('a mapped hint waits for metadata on a bare URL but still prefetches an explicit table', async () => {
    rememberResource({ id: 'a', map: { available: true }, query_mode: 'ingested', ingestion: { snapshot_id: SNAPSHOT_1 } });
    fetchResource.mockImplementation(() => new Promise(() => {}));
    const open = path => render(<MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    const view = open('/resources/a');
    expect(queryResource).not.toHaveBeenCalled();
    view.unmount();
    open('/resources/a?view=table');
    expect(queryResource).toHaveBeenCalledTimes(1);
  });

  test('a hint for an unprepared resource or a filtered view starts nothing before the metadata', async () => {
    rememberResource({ id: 'a', query_mode: 'ingestable' });
    fetchResource.mockImplementation(() => new Promise(() => {}));
    const first = render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(queryResource).not.toHaveBeenCalled();
    first.unmount();
    rememberResource({ id: 'a', query_mode: 'ingested', ingestion: { snapshot_id: SNAPSHOT_1 } });
    render(<MemoryRouter initialEntries={['/resources/a?q=ottawa']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await pause(300);
    expect(queryResource).not.toHaveBeenCalled();
  });
});

describe('ResourcePage embedded initial data', () => {
  const embed = ({ path = '/resources/a', page = 0, resource = prepared().data, rows = pageEnvelope('a', 0), version = 1 } = {}) => {
    const element = document.createElement('script');
    element.type = 'application/json';
    element.id = 'cq-initial';
    element.textContent = JSON.stringify({ version, path, page, resource: { data: resource, pagination: { nextCursor: null }, meta: {} }, rows })
      .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
    document.body.appendChild(element);
  };
  const prepared = () => ({ data: { ...resourceEnvelope('a').data,
    ingestion: { ingested_at: '2026-09-01', snapshot_id: SNAPSHOT_1, row_count: 200, fields: [{ id: 'name', type: 'TEXT' }] } } });

  beforeEach(() => {
    queryResource.mockImplementation((id, { offset = 0 } = {}) => Promise.resolve(pageEnvelope(id, offset)));
  });
  afterEach(() => {
    document.getElementById('cq-initial')?.remove();
  });

  test('a direct visit draws the embedded page at once and makes no request for it', async () => {
    embed({ rows: { ...pageEnvelope('a', 0), data: { ...pageEnvelope('a', 0).data, records: [{ _id: 1, name: 'row-inline' }] } } });
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(screen.getByText('row-inline')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Resource a', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('200 rows')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading the data...' })).toBeNull();
    expect(document.getElementById('cq-initial')).toBeNull();
    await waitFor(() => expect(recordResourceActivity).toHaveBeenCalledWith('a', expect.any(Object)));
    expect(fetchResource).not.toHaveBeenCalled();
    expect(queryResource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('row-a-50');
    expect(queryResource).toHaveBeenCalledTimes(1);
    expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ offset: 50, snapshot: SNAPSHOT_1 }), expect.any(Object));
  });

  test('a block for another URL, page or snapshot is ignored and the usual requests run', async () => {
    embed({ path: '/resources/a?page=3', page: 3 });
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('row-a-0')).toBeInTheDocument();
    expect(fetchResource).toHaveBeenCalledTimes(1);
    expect(queryResource).toHaveBeenCalledTimes(1);
    expect(document.getElementById('cq-initial')).toBeNull();
  });

  test('embedded metadata without rows still saves the metadata request', async () => {
    embed({ path: '/resources/a?view=chart', page: null, rows: null });
    render(<MemoryRouter initialEntries={['/resources/a?view=chart']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByTestId('chart')).toHaveAttribute('data-mode', 'ingested');
    expect(fetchResource).not.toHaveBeenCalled();
    expect(queryResource).not.toHaveBeenCalled();
    embed({ path: '/resources/a?page=1', page: null, rows: null });
    render(<MemoryRouter initialEntries={['/resources/a?page=1']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('row-a-50')).toBeInTheDocument();
    expect(fetchResource).not.toHaveBeenCalled();
    expect(queryResource).toHaveBeenCalledTimes(1);
  });

  test('a later metadata refresh fetches as usual', async () => {
    embed();
    recordResourceActivity.mockRejectedValueOnce(new NotIngestedError('expired', 409));
    fetchResource.mockResolvedValue({ data: { ...prepared().data, ingestion: { ...prepared().data.ingestion, snapshot_id: SNAPSHOT_2 } } });
    queryResource.mockImplementation((id, { offset = 0 } = {}) => Promise.resolve({ ...pageEnvelope(id, offset), meta: { query_mode: 'ingested', snapshot: { id: SNAPSHOT_2 } } }));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(screen.getByText('row-a-0')).toBeInTheDocument();
    await waitFor(() => expect(fetchResource).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(queryResource).toHaveBeenCalledWith('a', expect.objectContaining({ offset: 0, snapshot: SNAPSHOT_2 }), expect.any(Object)));
    expect(await screen.findByText('row-a-0')).toBeInTheDocument();
  });
});

describe('ResourcePage table frame and page box', () => {
  const prepared = () => ({ data: { ...resourceEnvelope('a').data,
    ingestion: { ingested_at: '2026-09-01', snapshot_id: SNAPSHOT_1, row_count: 200, fields: [{ id: 'name', type: 'TEXT' }] } } });

  beforeEach(() => {
    queryResource.mockImplementation((id, { offset = 0 } = {}) => Promise.resolve(pageEnvelope(id, offset)));
  });

  test('the recorded columns, row count and pager show while the first page loads', async () => {
    fetchResource.mockResolvedValue(prepared());
    let finish;
    queryResource.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByRole('heading', { name: 'Resource a', level: 1 });
    expect(screen.getByRole('status', { name: 'Loading the data...' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('columnheader', { name: 'nameTEXT' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^name · / })).toBeInTheDocument();
    expect(document.querySelectorAll('.cq-skel-cell').length).toBeGreaterThan(0);
    expect(screen.getByText('200 rows')).toBeInTheDocument();
    expect(screen.getByText('Page 1 / 4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    // The frame is on screen before the rows effect has even started its request.
    await waitFor(() => expect(queryResource).toHaveBeenCalledTimes(1));
    await act(async () => finish(pageEnvelope('a', 0)));
    expect(await screen.findByText('row-a-0')).toBeInTheDocument();
    expect(document.querySelectorAll('.cq-skel-cell')).toHaveLength(0);
    expect(screen.queryByRole('status', { name: 'Loading the data...' })).toBeNull();
  });

  test('a search keeps the generic count hidden until its page answers', async () => {
    fetchResource.mockResolvedValue(prepared());
    queryResource.mockImplementation(() => new Promise(() => {}));
    render(<MemoryRouter initialEntries={['/resources/a?q=ottawa']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByRole('heading', { name: 'Resource a', level: 1 });
    await waitFor(() => expect(queryResource).toHaveBeenCalled());
    expect(screen.getByRole('columnheader', { name: 'nameTEXT' })).toBeInTheDocument();
    expect(screen.queryByText('200 rows')).toBeNull();
    expect(screen.queryByText(/Page 1/)).toBeNull();
  });

  test('the page box jumps to a page, clamps to the last page and serves a seen page again at once', async () => {
    fetchResource.mockResolvedValue(prepared());
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a-0');
    const box = screen.getByRole('spinbutton', { name: 'Go to page' });
    expect(screen.getByRole('button', { name: 'Go' })).toBeDisabled();
    fireEvent.change(box, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(await screen.findByText('row-a-100')).toBeInTheDocument();
    expect(screen.getByText('Page 3 / 4')).toBeInTheDocument();
    expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ offset: 100, snapshot: SNAPSHOT_1 }), expect.any(Object));
    expect(box).toHaveValue(null);
    fireEvent.change(box, { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(await screen.findByText('row-a-150')).toBeInTheDocument();
    expect(screen.getByText('Page 4 / 4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    fireEvent.change(box, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(screen.getByText('row-a-100')).toBeInTheDocument();
    expect(queryResource).toHaveBeenCalledTimes(3);
  });

  test('another page shows its rows from the first one, keeping the sideways position', async () => {
    fetchResource.mockResolvedValue(prepared());
    let finish;
    queryResource.mockImplementation((id, { offset = 0, sort } = {}) => offset === 50
      ? new Promise(resolve => { finish = resolve; })
      : Promise.resolve(pageEnvelope(id, offset + (sort ? 1000 : 0))));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a-0');
    const table = document.querySelector('.cq-table-wrap');
    // jsdom has no layout: give the box a position the visitor scrolled to.
    const placeBox = (top, left = 120) => {
      Object.defineProperty(table, 'scrollTop', { value: top, writable: true, configurable: true });
      Object.defineProperty(table, 'scrollLeft', { value: left, writable: true, configurable: true });
    };
    placeBox(400);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    // The rows on screen, and the place in them, stay until page 2 arrives.
    expect(table.scrollTop).toBe(400);
    await act(async () => finish(pageEnvelope('a', 50)));
    expect(await screen.findByText('row-a-50')).toBeInTheDocument();
    expect(table.scrollTop).toBe(0);
    expect(table.scrollLeft).toBe(120);
    // A page already seen is drawn at once, also from its first row.
    placeBox(300);
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(screen.getByText('row-a-0')).toBeInTheDocument();
    expect(table.scrollTop).toBe(0);
    // A new sort starts the table over too.
    placeBox(250);
    fireEvent.click(screen.getByRole('button', { name: 'nameTEXT' }));
    expect(await screen.findByText('row-a-1000')).toBeInTheDocument();
    expect(table.scrollTop).toBe(0);
  });
});

describe('ResourcePage preview while a file is prepared', () => {
  const unprepared = () => ({ data: { ...resourceEnvelope('a').data, query_mode: 'ingestable',
    preparation: { supported: true, enabled: true, freshness: 'unprepared' } } });
  const prepared = () => ({ data: { ...resourceEnvelope('a').data, preparation: { supported: true, enabled: true, freshness: 'current' },
    ingestion: { ingested_at: '2026-10-16', snapshot_id: SNAPSHOT_1, row_count: 200, fields: [{ id: 'name', type: 'TEXT' }] } } });
  beforeEach(() => {
    queryResource.mockImplementation((id, { offset = 0 } = {}) => Promise.resolve(pageEnvelope(id, offset)));
  });
  const previewEnvelope = () => ({
    data: { fields: [{ id: 'Year', type: 'INTEGER', original_label: 'Year' }, { id: 'City', type: 'TEXT', original_label: 'City' }],
      records: [{ Year: '2024', City: 'preview-ottawa' }, { Year: '2025', City: 'preview-hull' }], truncated: true, sampled_rows: 2, bytes_read: 262144, content_length: 111600495 },
    meta: { query_mode: 'preview' },
  });

  test('the first rows are the table at once, and the whole file answers search and sort with no request until its copy replaces it', async () => {
    // The copy has the file's columns, as the loader gives them.
    const copy = () => ({ data: { ...prepared().data, ingestion: { ...prepared().data.ingestion,
      fields: [{ id: 'Year', type: 'INTEGER', original_label: 'Year' }, { id: 'City', type: 'TEXT', original_label: 'City' }] } } });
    fetchResource.mockResolvedValueOnce(unprepared()).mockResolvedValue(copy());
    fetchResourcePreview.mockResolvedValue(previewEnvelope());
    let readFile;
    fetchResourceRows.mockImplementationOnce(() => new Promise(resolve => { readFile = resolve; }));
    prepareResource.mockResolvedValue({ data: { id: 777, status: 'pending' } });
    let finish;
    fetchJob.mockResolvedValueOnce({ data: { id: 777, status: 'running', progress: { phase: 'downloading', bytes: 52428800, content_length: 111600495, rows: null, updated_at: '2026-10-16T00:00:00.000Z' } } })
      .mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('preview-ottawa')).toBeInTheDocument();
    // Silent: no preview banner and no preparation card while rows are on screen.
    expect(screen.queryByText('Preview')).toBeNull();
    expect(screen.queryByText('Preparing your table and charts…')).toBeNull();
    expect(screen.getByRole('button', { name: /Year/ })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /City · / })).toBeInTheDocument();
    await waitFor(() => expect(fetchResourceRows).toHaveBeenCalledWith('a', expect.objectContaining({ snapshot: undefined })));
    await act(async () => readFile({
      data: {
        fields: [{ id: '_id', type: 'int' }, { id: 'Year', type: 'INTEGER', original_label: 'Year' }, { id: 'City', type: 'TEXT', original_label: 'City' }],
        rows: [['1', '2024', 'preview-ottawa'], ['2', '2025', 'preview-hull'], ['3', '2026', 'file-gatineau']],
        total: 3,
        complete: true
      },
      meta: { origin: 'file', query_mode: 'ingestable' }
    }));
    expect(await screen.findByText('file-gatineau')).toBeInTheDocument();
    expect(screen.getByText('3 rows')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Year/ }));
    fireEvent.click(screen.getByRole('button', { name: /Year/ }));
    await waitFor(() => expect(screen.getAllByRole('row')[2]).toHaveTextContent('file-gatineau'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Full-text search in this table...' }), { target: { value: 'hull' } });
    await waitFor(() => expect(screen.queryByText('file-gatineau')).toBeNull());
    expect(screen.getByText('preview-hull')).toBeInTheDocument();
    expect(queryResource).not.toHaveBeenCalled();
    // The prepared copy takes over, with the visitor's search and sort.
    await waitFor(() => expect(finish).toBeTruthy(), { timeout: 4000 });
    await act(async () => finish({ data: { id: 777, status: 'done' } }));
    expect(await screen.findByText('row-a-0')).toBeInTheDocument();
    expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ q: 'hull', sort: 'Year desc' }), expect.anything());
    expect(screen.queryByText('The updated file has different columns. Affected filters or sorting were cleared.')).toBeNull();
    expect(fetchResourcePreview).toHaveBeenCalledTimes(1);
  });

  test('a small copy replacing the file is read whole, and no server page is asked for in between', async () => {
    const fields = [{ id: 'Year', type: 'INTEGER', original_label: 'Year' }, { id: 'City', type: 'TEXT', original_label: 'City' }];
    const copy = () => ({ data: { ...prepared().data, ingestion: { ...prepared().data.ingestion, fields } } });
    fetchResource.mockResolvedValueOnce(unprepared()).mockResolvedValue(copy());
    fetchResourcePreview.mockResolvedValue(previewEnvelope());
    let readCopy;
    fetchResourceRows
      .mockResolvedValueOnce({ data: { fields: [{ id: '_id', type: 'int' }, ...fields],
        rows: [['1', '2024', 'preview-ottawa'], ['2', '2025', 'preview-hull'], ['3', '2026', 'file-gatineau']], total: 3, complete: true },
      meta: { origin: 'file', query_mode: 'ingestable' } })
      .mockImplementationOnce(() => new Promise(resolve => { readCopy = resolve; }));
    prepareResource.mockResolvedValue({ data: { id: 780, status: 'pending' } });
    let finish;
    fetchJob.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('file-gatineau')).toBeInTheDocument();
    await waitFor(() => expect(finish).toBeTruthy(), { timeout: 4000 });
    await act(async () => finish({ data: { id: 780, status: 'done' } }));
    await waitFor(() => expect(fetchResourceRows).toHaveBeenCalledTimes(2));
    expect(fetchResourceRows).toHaveBeenLastCalledWith('a', expect.objectContaining({ snapshot: SNAPSHOT_1 }));
    // The file's rows stay while the copy is read; the server is not asked for a page meanwhile.
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(screen.getByText('file-gatineau')).toBeInTheDocument();
    expect(queryResource).not.toHaveBeenCalled();
    await act(async () => readCopy({ data: { fields: [{ id: '_id', type: 'int' }, ...fields],
      rows: [['1', '2024', 'copy-ottawa'], ['2', '2025', 'copy-hull'], ['3', '2026', 'copy-gatineau']], total: 3, complete: true },
    meta: { origin: 'copy', query_mode: 'ingested', snapshot: { id: SNAPSHOT_1 } } }));
    expect(await screen.findByText('copy-gatineau')).toBeInTheDocument();
    expect(queryResource).not.toHaveBeenCalled();
  });

  test('when the preparation fails with part of a file held, the rows answer what they can and say so', async () => {
    fetchResource.mockResolvedValue(unprepared());
    fetchResourcePreview.mockResolvedValue(previewEnvelope());
    fetchResourceRows.mockResolvedValueOnce({ data: {
      fields: [{ id: '_id', type: 'int' }, { id: 'Year', type: 'INTEGER', original_label: 'Year' }, { id: 'City', type: 'TEXT', original_label: 'City' }],
      rows: [['1', '2024', 'preview-ottawa'], ['2', '2025', 'preview-hull'], ['3', '2026', 'file-gatineau']], total: null, complete: false },
    meta: { origin: 'file', query_mode: 'ingestable' } });
    prepareResource.mockResolvedValue({ data: { id: 781, status: 'pending' } });
    fetchJob.mockResolvedValue({ data: { id: 781, status: 'failed', failure_reason: 'invalid_file',
      retry_at: new Date(Date.now() + 3600000).toISOString() } });
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('file-gatineau')).toBeInTheDocument();
    expect(await screen.findByText(/Showing the first 3 rows of the file\. The full table could not be loaded\./, {}, { timeout: 5000 })).toBeInTheDocument();
    // A search none of the rows held match shows no rows, not a table waiting for more.
    fireEvent.change(screen.getByRole('textbox', { name: 'Full-text search in this table...' }), { target: { value: 'montreal' } });
    await waitFor(() => expect(screen.queryByText('file-gatineau')).toBeNull());
    expect(screen.getByText(/Showing the first 3 rows/)).toBeInTheDocument();
    expect(document.querySelector('.opacity-60')).toBeNull();
    // A filter the rows held cannot read says so.
    fireEvent.change(screen.getByRole('textbox', { name: /City · / }), { target: { value: '>m' } });
    expect(await screen.findByText(/This filter can't be applied to this file/)).toBeInTheDocument();
    // A file that is not prepared has no server export.
    expect(screen.queryByText('Download CSV (filtered)')).toBeNull();
    expect(queryResource).not.toHaveBeenCalled();
  });

  test("a column the copy names differently keeps the visitor's sort and page, with no notice", async () => {
    const fileFields = [{ id: 'Year 2', type: 'INTEGER', original_label: 'Year' }, { id: 'City', type: 'TEXT', original_label: 'City' }];
    const copy = () => ({ data: { ...prepared().data, ingestion: { ...prepared().data.ingestion,
      fields: [{ id: 'Year', type: 'INTEGER', original_label: 'Year' }, { id: 'City', type: 'TEXT', original_label: 'City' }] } } });
    fetchResource.mockResolvedValueOnce(unprepared()).mockResolvedValue(copy());
    fetchResourcePreview.mockResolvedValue({ ...previewEnvelope(), data: { ...previewEnvelope().data, fields: fileFields,
      records: [{ 'Year 2': '2024', City: 'preview-ottawa' }] } });
    prepareResource.mockResolvedValue({ data: { id: 779, status: 'pending' } });
    let finish;
    fetchJob.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<MemoryRouter initialEntries={['/resources/a?sort=Year%202%20desc&page=2']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await waitFor(() => expect(finish).toBeTruthy(), { timeout: 4000 });
    await act(async () => finish({ data: { id: 779, status: 'done' } }));
    await waitFor(() => expect(queryResource).toHaveBeenCalled());
    expect(queryResource).toHaveBeenLastCalledWith('a', expect.objectContaining({ sort: 'Year desc', offset: 100 }), expect.anything());
    expect(screen.queryByText('The updated file has different columns. Affected filters or sorting were cleared.')).toBeNull();
  });

  test('a failed preview shows the table shape under the progress line, and other formats never ask for one', async () => {
    fetchResource.mockResolvedValue(unprepared());
    fetchResourcePreview.mockRejectedValue(new Error('upstream'));
    prepareResource.mockResolvedValue({ data: { id: 778, status: 'pending' } });
    fetchJob.mockImplementation(() => new Promise(() => {}));
    const first = render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('Preparing this file automatically…')).toBeInTheDocument();
    await waitFor(() => expect(fetchResourcePreview).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('table-preparing')).toBeInTheDocument();
    expect(screen.queryByText('Preview')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    first.unmount();
    fetchResourcePreview.mockClear();
    fetchResource.mockResolvedValue({ data: { ...unprepared().data, format: 'XLSX', url: 'https://example.test/a.xlsx' } });
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('Preparing this file automatically…')).toBeInTheDocument();
    expect(fetchResourcePreview).not.toHaveBeenCalled();
  });
});

describe('ResourcePage chart loading card', () => {
  const unprepared = () => ({ data: { ...resourceEnvelope('a').data, query_mode: 'ingestable',
    preparation: { supported: true, enabled: true, freshness: 'unprepared' } } });
  const prepared = () => ({ data: { ...resourceEnvelope('a').data, preparation: { supported: true, enabled: true, freshness: 'current' },
    ingestion: { ingested_at: '2026-10-31', snapshot_id: SNAPSHOT_1, row_count: 200, fields: [{ id: 'name', type: 'TEXT' }] } } });
  const renderChart = () => render(<MemoryRouter initialEntries={['/resources/a?view=chart']}>
    <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
  </MemoryRouter>);

  test('switching to Chart preloads the renderer and speeds up the existing job’s final check', async () => {
    fetchResource.mockResolvedValueOnce(unprepared()).mockResolvedValue(prepared());
    prepareResource.mockResolvedValue({ data: { id: 993, status: 'pending' } });
    const first = Promise.withResolvers();
    const last = Promise.withResolvers();
    fetchJob.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await waitFor(() => expect(fetchJob).toHaveBeenCalledTimes(1));
    expect(ChartPanel.preload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
    await waitFor(() => expect(ChartPanel.preload).toHaveBeenCalledTimes(1));
    vi.useFakeTimers();
    try {
      await act(async () => first.resolve({ data: { id: 993, status: 'running', progress: { phase: 'finishing' } } }));
      await act(async () => vi.advanceTimersByTimeAsync(499));
      expect(fetchJob).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(fetchJob).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
    expect(screen.queryByTestId('chart')).toBeNull();
    await act(async () => last.resolve({ data: { id: 993, status: 'done' } }));
    expect(await screen.findByTestId('chart')).toHaveAttribute('data-snapshot', SNAPSHOT_1);
    expect(prepareResource).toHaveBeenCalledTimes(1);
  });

  test('counts one percentage from the preparation to the drawn chart, with no step back after the job', async () => {
    let reloaded;
    fetchResource.mockResolvedValueOnce(unprepared()).mockImplementation(() => new Promise(resolve => { reloaded = resolve; }));
    prepareResource.mockResolvedValue({ data: { id: 991, status: 'pending' } });
    let finish;
    fetchJob.mockResolvedValueOnce({ data: { id: 991, status: 'running', progress: { phase: 'loading', bytes: 9000, content_length: 9000, rows: 41000, read_fraction: 0.5, updated_at: '2026-10-31T23:00:00.000Z' } } })
      .mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    renderChart();
    const bar = await screen.findByRole('progressbar', { name: 'Building the chart…' });
    expect(await screen.findByText('Loading rows: 41,000')).toBeInTheDocument();
    expect(ChartPanel.preload).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('chart')).toBeNull();
    expect(screen.queryByText('Preparing your table and charts…')).toBeNull();
    await waitFor(() => expect(Number(bar.getAttribute('value'))).toBeGreaterThan(30), { timeout: 3000 });
    const loading = Number(bar.getAttribute('value'));
    await waitFor(() => expect(finish).toBeTruthy(), { timeout: 4000 });
    await act(async () => finish({ data: { id: 991, status: 'done' } }));
    expect(await screen.findByText('Opening the chart…')).toBeInTheDocument();
    expect(screen.queryByTestId('chart')).toBeNull();
    expect(screen.queryByText('Preparing this file automatically…')).toBeNull();
    expect(Number(screen.getByRole('progressbar').getAttribute('value'))).toBeGreaterThanOrEqual(loading);
    await act(async () => reloaded(prepared()));
    expect(await screen.findByTestId('chart')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('progressbar')).toHaveAttribute('value', '100'), { timeout: 3000 });
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull(), { timeout: 3000 });
  });

  test('a busy queue keeps the preparation card and its retry note, with no percentage', async () => {
    fetchResource.mockResolvedValue(unprepared());
    prepareResource.mockRejectedValue(new ApiError('Too many requests', 429, { retry_after: 30 }));
    renderChart();
    expect(await screen.findByText('Preparation is busy. This page will try again automatically.')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  test('a failed job shows its reason, and the retry starts the count again from the beginning', async () => {
    fetchResource.mockResolvedValue(unprepared());
    prepareResource.mockResolvedValue({ data: { id: 992, status: 'pending' } });
    fetchJob.mockResolvedValueOnce({ data: { id: 992, status: 'failed', failure_reason: 'temporary', retry_at: new Date(Date.now() + 800).toISOString() } })
      .mockImplementation(() => new Promise(() => {}));
    renderChart();
    expect(await screen.findByText('A temporary problem interrupted preparation. Any existing copy remains available.')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
    const bar = await screen.findByRole('progressbar', { name: 'Building the chart…' }, { timeout: 3000 });
    expect(Number(bar.getAttribute('value'))).toBeLessThan(10);
    await waitFor(() => expect(prepareResource).toHaveBeenCalledTimes(2));
  });
});

test('a keepalive detecting expiry refreshes metadata and prepares once', async () => {
  const { NotIngestedError } = await import('../api/client.js');
  recordResourceActivity.mockRejectedValueOnce(new NotIngestedError('expired', 409));
  const cold = { ...resourceEnvelope('a').data, query_mode: 'ingestable', preparation: { supported: true, enabled: true, freshness: 'unprepared' } };
  const ready = { ...resourceEnvelope('a').data, ingestion: { ingested_at: '2026-09-27' }, preparation: { supported: true, enabled: true, freshness: 'current' } };
  fetchResource.mockResolvedValueOnce(resourceEnvelope('a')).mockResolvedValueOnce({ data: cold }).mockResolvedValue({ data: ready });
  prepareResource.mockResolvedValue({ data: { id: 888, status: 'pending' } });
  fetchJob.mockResolvedValue({ data: { id: 888, status: 'done' } });
  render(<MemoryRouter initialEntries={['/resources/a']}>
    <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
  </MemoryRouter>);
  await waitFor(() => expect(fetchResource).toHaveBeenCalledTimes(3));
  expect(await screen.findByText('row-a')).toBeInTheDocument();
  expect(prepareResource).toHaveBeenCalledTimes(1);
  expect(recordResourceActivity).toHaveBeenCalled();
});

test('a file whose details load joins this browser’s recently viewed list', async () => {
  render(<MemoryRouter initialEntries={['/resources/a']}>
    <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
  </MemoryRouter>);
  await waitFor(() => expect(JSON.parse(localStorage.getItem('cq-recent') || '[]')).toHaveLength(1));
  expect(JSON.parse(localStorage.getItem('cq-recent'))[0]).toMatchObject({ kind: 'resource', id: 'a', path: '/resources/a' });
});

describe('ResourcePage and the hosted table watch', () => {
  const watchSlot = () => JSON.parse(screen.getByTestId('watch-slot').textContent);

  test('the Table tab hands it the table, the applied search and filters, and how many rows match', async () => {
    render(<MemoryRouter initialEntries={['/resources/a?q=king&cf=' + encodeURIComponent(JSON.stringify({ name: '=row-a', other: '  ' }))]}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('row-a')).toBeInTheDocument();
    await waitFor(() => expect(watchSlot()).toEqual({ resourceId: 'a', q: 'king', filters: { name: { op: 'eq', value: 'row-a' } }, total: 200 }));
    // A typed search reaches it once it is applied to the table, not on every keystroke. Until that search's own
    // rows are on screen the count is unknown: the rows still shown belong to the search before.
    let answer;
    queryResource.mockImplementation((id, options) => (options.q === 'queen'
      ? new Promise(resolve => { answer = () => resolve({ ...pageEnvelope(id, 0, 7), data: { ...pageEnvelope(id, 0, 7).data, records: [{ _id: 1, name: 'row-queen' }] } }); })
      : Promise.resolve(pageEnvelope(id))));
    fireEvent.change(screen.getByPlaceholderText('Full-text search in this table...'), { target: { value: 'queen' } });
    expect(watchSlot().q).toBe('king');
    await waitFor(() => expect(watchSlot()).toEqual({ resourceId: 'a', q: 'queen', filters: { name: { op: 'eq', value: 'row-a' } }, total: null }));
    expect(screen.getByText('row-a')).toBeInTheDocument();
    // The search is applied a moment before its request starts: answer it once it is out.
    await waitFor(() => expect(answer).toBeInstanceOf(Function));
    await act(async () => { answer(); });
    expect(await screen.findByText('row-queen')).toBeInTheDocument();
    await waitFor(() => expect(watchSlot().total).toBe(7));
  });

  test('nothing is offered until the table shows something', async () => {
    queryResource.mockRejectedValue(new Error('Row query unavailable'));
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('Row query unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('watch-slot')).toBeNull();
  });

  test('a table with no search is offered whole, with its row count', async () => {
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('row-a')).toBeInTheDocument();
    expect(watchSlot()).toEqual({ resourceId: 'a', q: '', filters: {}, total: 200 });
  });

  test('the Chart and Map tabs, and a file with no table, do not offer it', async () => {
    fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data,
      ingestion: { ingested_at: '2026-09-01', fields: [{ id: 'name', type: 'TEXT' }] }, map: { available: true, extent: [-79, 43, -78, 44] } } });
    const first = render(<MemoryRouter initialEntries={['/resources/a?view=chart']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByTestId('chart')).toBeInTheDocument();
    expect(screen.queryByTestId('watch-slot')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    expect(await screen.findByText('live-map-a')).toBeInTheDocument();
    expect(screen.queryByTestId('watch-slot')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(await screen.findByTestId('watch-slot')).toBeInTheDocument();
    first.unmount();
    fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data, query_mode: 'file-only', preparation: { supported: false } } });
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByRole('link', { name: 'Download it here' })).toBeInTheDocument();
    expect(screen.queryByTestId('watch-slot')).toBeNull();
  });
});

describe('ResourcePage table searches and the hosted gate', () => {
  afterEach(() => {
    delete window.umami;
  });
  const searchBox = () => screen.getByPlaceholderText('Full-text search in this table...');

  test('each table control asks the gate with its kind and value', async () => {
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(allowQuery).toHaveBeenLastCalledWith('page', { resource: 'a', page: 1, current: 0, view: 'table' });
    fireEvent.change(searchBox(), { target: { value: 'Ottawa' } });
    expect(allowQuery).toHaveBeenLastCalledWith('search', { resource: 'a', value: 'Ottawa', current: '', view: 'table' });
    fireEvent.change(screen.getByRole('textbox', { name: 'name · filter...' }), { target: { value: 'row' } });
    expect(allowQuery).toHaveBeenLastCalledWith('filter', { resource: 'a', field: 'name', value: 'row', current: '', view: 'table' });
    fireEvent.click(screen.getByRole('button', { name: 'nameTEXT' }));
    expect(allowQuery).toHaveBeenLastCalledWith('sort', { resource: 'a', value: 'name asc', current: null, view: 'table' });
    fireEvent.change(searchBox(), { target: { value: 'Ottaw' } });
    expect(allowQuery).toHaveBeenLastCalledWith('search', { resource: 'a', value: 'Ottaw', current: 'Ottawa', view: 'table' });
    fireEvent.click(screen.getByRole('button', { name: 'nameTEXT' }));
    expect(allowQuery).toHaveBeenLastCalledWith('sort', { resource: 'a', value: 'name desc', current: 'name asc', view: 'table' });
    await waitFor(() => expect(queryResource).toHaveBeenLastCalledWith('a',
      expect.objectContaining({ q: 'Ottaw', sort: 'name desc', offset: 0 }), expect.any(Object)));
  });

  test('a search typed on the Chart tab tells the gate so', async () => {
    fetchResource.mockResolvedValue({ data: { ...resourceEnvelope('a').data,
      ingestion: { ingested_at: '2026-09-01', fields: [{ id: 'name', type: 'TEXT' }] } } });
    render(<MemoryRouter initialEntries={['/resources/a?view=chart']}>
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByTestId('chart');
    fireEvent.change(searchBox(), { target: { value: 'Ottawa' } });
    expect(allowQuery).toHaveBeenLastCalledWith('search', { resource: 'a', value: 'Ottawa', current: '', view: 'chart' });
  });

  test('a refused change leaves the table, its inputs and the address as they were', async () => {
    window.umami = { track: vi.fn() };
    render(<MemoryRouter initialEntries={['/resources/a']}>
      <ResourceHistoryNavigation />
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('row-a');
    allowQuery.mockImplementation(() => false);
    fireEvent.change(searchBox(), { target: { value: 'Ottawa' } });
    expect(searchBox()).toHaveValue('');
    const filter = screen.getByRole('textbox', { name: 'name · filter...' });
    fireEvent.change(filter, { target: { value: 'row' } });
    expect(filter).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'nameTEXT' }));
    expect(screen.getByRole('columnheader', { name: 'nameTEXT' })).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    // A typed page that was refused stays in its box.
    const box = screen.getByRole('spinbutton', { name: 'Go to page' });
    fireEvent.change(box, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(box).toHaveValue(3);
    expect(screen.getByText('Page 1 / 4')).toBeInTheDocument();
    await act(async () => pause(300));
    expect(allowQuery.mock.calls.map(([kind]) => kind)).toEqual(['search', 'filter', 'sort', 'page', 'page']);
    expect(queryResource).not.toHaveBeenCalledWith('a', expect.objectContaining({ q: 'Ottawa' }), expect.anything());
    expect(queryResource).not.toHaveBeenCalledWith('a', expect.objectContaining({ sort: 'name asc' }), expect.anything());
    expect(queryResource).not.toHaveBeenCalledWith('a', expect.objectContaining({ offset: 50 }), expect.anything());
    expect(screen.getByText('row-a')).toBeInTheDocument();
    expect(screen.getByLabelText('Current resource URL').textContent).toBe('');
    const events = window.umami.track.mock.calls.map(([name]) => name);
    expect(events).not.toContain('resource_sort');
    expect(events).not.toContain('resource_page');
  });

  test('a shared link, a link to another view and Back never ask the gate', async () => {
    render(<MemoryRouter initialEntries={['/resources/a?q=first&page=1']}>
      <ResourceHistoryNavigation />
      <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
    </MemoryRouter>);
    await waitFor(() => expect(queryResource).toHaveBeenCalledWith('a',
      expect.objectContaining({ q: 'first', offset: 50 }), expect.any(Object)));
    fireEvent.click(screen.getByRole('button', { name: 'Open another resource view' }));
    await waitFor(() => expect(queryResource).toHaveBeenCalledWith('a',
      expect.objectContaining({ q: 'second', sort: 'name desc', offset: 100 }), expect.any(Object)));
    fireEvent.click(screen.getByRole('button', { name: 'History back' }));
    await waitFor(() => expect(searchBox()).toHaveValue('first'));
    await act(async () => pause(300));
    expect(allowQuery).not.toHaveBeenCalled();
  });
});

describe('ResourcePage summary', () => {
  const summary = {
    version: 1, resource: { id: 'a', title: { en: 'Resource a', fr: 'Ressource a' } },
    table: { origin: 'prepared', read_at: '2026-09-01T00:00:00.000Z', rows: 200, columns_total: 1,
      columns: [{ id: 'name', label: 'Name', type: 'text', role: 'label' }], shape: 'records', preview: null, charts: null },
    coverage: null, frequency: null, only_table: false,
  };
  const embed = (extra) => {
    const element = document.createElement('script');
    element.type = 'application/json';
    element.id = 'cq-initial';
    element.textContent = JSON.stringify({ version: 1, path: '/resources/a', page: null,
      resource: { ...resourceEnvelope('a'), pagination: { nextCursor: null }, meta: {} }, rows: null, ...extra });
    document.body.appendChild(element);
  };
  const renderAt = () => render(<MemoryRouter initialEntries={['/resources/a']}>
    <Routes><Route path="/resources/:id" element={<ResourcePage />} /></Routes>
  </MemoryRouter>);

  test('says what the table holds from the page itself, without asking', async () => {
    embed({ summary });
    renderAt();
    const heading = await screen.findByRole('heading', { level: 2, name: 'What’s in this data' });
    expect(heading.closest('section')).toHaveTextContent('CanQuery’s prepared copy of this file has 200 rows and 1 column.');
    expect(heading.closest('section')).toHaveTextContent('CanQuery reads it as a table of records, one per row.');
    expect(screen.getByRole('columnheader', { name: 'Read as' })).toBeInTheDocument();
    expect(fetchResourceSummary).not.toHaveBeenCalled();
  });

  test('says nothing when the page has nothing to say, and asks after an in-app visit', async () => {
    embed({ summary: null });
    const { unmount } = renderAt();
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2, name: 'What’s in this data' })).not.toBeInTheDocument();
    expect(fetchResourceSummary).not.toHaveBeenCalled();
    unmount();
    // Another tab: nothing read yet, so the page asks.
    clearDataSummaries();
    fetchResourceSummary.mockResolvedValueOnce(summary);
    renderAt();
    expect(await screen.findByRole('heading', { level: 2, name: 'What’s in this data' })).toBeInTheDocument();
    expect(fetchResourceSummary).toHaveBeenCalledWith('a', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });
});
