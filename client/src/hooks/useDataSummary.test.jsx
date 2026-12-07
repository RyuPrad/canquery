import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../api/catalog.js', () => ({ fetchResourceSummary: vi.fn(), fetchDatasetSummary: vi.fn() }));
import { fetchDatasetSummary, fetchResourceSummary } from '../api/catalog.js';
import useDataSummary, { clearDataSummaries } from './useDataSummary.js';

const summary = (rows) => ({ version: 1, resource: { id: 'r1', title: { en: 'x' } }, table: { origin: 'prepared', rows }, coverage: null, frequency: null });

beforeEach(() => {
  vi.clearAllMocks();
  clearDataSummaries();
});

describe('a page\'s summary', () => {
  test('comes from the page on a direct visit, and again at once when the page comes back', async () => {
    const first = renderHook(() => useDataSummary('resource', 'r1', summary(1)));
    expect(first.result.current).toEqual(summary(1));
    first.unmount();
    // Back or Forward: no block in the page any more, and no request either.
    const again = renderHook(() => useDataSummary('resource', 'r1', undefined));
    expect(again.result.current).toEqual(summary(1));
    await act(async () => {});
    expect(fetchResourceSummary).not.toHaveBeenCalled();
  });

  test('is asked for once on an in-app visit, kept when the page has nothing to say, and not asked while disabled', async () => {
    fetchDatasetSummary.mockResolvedValue(null);
    const { result, rerender } = renderHook(({ enabled }) => useDataSummary('dataset', 'd1', undefined, { enabled }), { initialProps: { enabled: false } });
    await act(async () => {});
    expect(fetchDatasetSummary).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await waitFor(() => expect(fetchDatasetSummary).toHaveBeenCalledTimes(1));
    expect(fetchDatasetSummary).toHaveBeenCalledWith('d1', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(result.current).toBeNull();
    rerender({ enabled: true });
    await act(async () => {});
    expect(fetchDatasetSummary).toHaveBeenCalledTimes(1);
  });

  test('is asked for again when the page\'s table changes, not when the page first learns which it is', async () => {
    fetchResourceSummary.mockResolvedValueOnce(summary(null)).mockResolvedValueOnce(summary(200));
    const { result, rerender } = renderHook(({ revision }) => useDataSummary('resource', 'r1', undefined, { revision }), { initialProps: { revision: null } });
    await waitFor(() => expect(result.current).toEqual(summary(null)));
    // The metadata arrives: the summary read meanwhile belongs to it.
    rerender({ revision: 'none' });
    await act(async () => {});
    expect(fetchResourceSummary).toHaveBeenCalledTimes(1);
    // The file is prepared on the page: its summary gains the table.
    rerender({ revision: 'cqs1_' + '1'.repeat(64) });
    await waitFor(() => expect(result.current).toEqual(summary(200)));
    expect(fetchResourceSummary).toHaveBeenCalledTimes(2);
  });

  test('leaves the section out when the request fails', async () => {
    fetchResourceSummary.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useDataSummary('resource', 'r9', undefined));
    await waitFor(() => expect(fetchResourceSummary).toHaveBeenCalledTimes(1));
    expect(result.current).toBeNull();
  });
});
