import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { EMPTY_CATALOG_SEARCH } from '../utils/catalogSearchState.js';
import useFacetSnapshot from './useFacetSnapshot.js';
import { fetchDatasetFacets } from '../api/catalog.js';

vi.mock('../api/catalog.js', () => ({ fetchDatasetFacets: vi.fn() }));

test('counts dim while filters change and never show keywords from the other language', async () => {
  const searches = [];
  fetchDatasetFacets.mockImplementation(() => new Promise(resolve => searches.push(resolve)));
  const { result, rerender } = renderHook(({ lang, q }) =>
    useFacetSnapshot({ ...EMPTY_CATALOG_SEARCH, q }, lang), { initialProps: { lang: 'en', q: '' } });
  await waitFor(() => expect(searches).toHaveLength(1));
  const en = { total: 20, facets: { keyword: [{ value: 'parks', count: 20 }] } };
  await act(async () => searches[0](en));
  rerender({ lang: 'en', q: 'land' });
  expect(result.current).toMatchObject({ stale: true, status: 'loading', total: 20 });
  await waitFor(() => expect(searches).toHaveLength(2));
  rerender({ lang: 'fr', q: 'land' });
  expect(result.current).toMatchObject({ status: 'loading', total: null, facets: null });
  await waitFor(() => expect(searches).toHaveLength(3));
  await act(async () => searches[2]({ total: 0, facets: { keyword: [] } }));
  await act(async () => searches[1](en));
  expect(result.current).toMatchObject({ stale: false, status: 'ready', total: 0, facets: { keyword: [] } });
});
