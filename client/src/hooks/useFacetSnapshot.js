import { useEffect, useState } from 'react';
import { fetchDatasetFacets } from '../api/catalog.js';
import { catalogApiParams, CATALOG_LIST_KEYS } from '../utils/catalogSearchState.js';

// One count request per set of filters and language. Paging and reordering
// only change the list. Retry also leaves that list and its position alone.
export default function useFacetSnapshot(search, lang, enabled = true) {
  const params = { ...catalogApiParams(search), sort: undefined, lang };
  for (const name of CATALOG_LIST_KEYS) {
    if (params[name]) params[name] = [...params[name]].sort();
  }
  const key = enabled ? JSON.stringify(params) : null;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const { signal } = controller;
    const settle = (data) => {
      if (signal.aborted) return;
      // Leave the last good counts dimmed during loading and failures,
      // but never carry keywords over from the other language.
      setState((previous) => ({
        key, lang, attempt, ready: Boolean(data),
        last: data || (previous?.lang === lang ? previous.last : null)
      }));
    };
    Promise.resolve()
      .then(() => signal.aborted ? null : fetchDatasetFacets(JSON.parse(key), { signal }))
      .then(settle, () => settle(null));
    return () => controller.abort();
  }, [key, lang, attempt]);

  const shown = enabled && state?.lang === lang ? state.last : null;
  const current = enabled && state?.key === key && state.attempt === attempt;
  const status = !enabled ? 'idle' : !current ? 'loading' : state.ready ? 'ready' : 'unavailable';
  return {
    facets: shown?.facets ?? null,
    total: shown?.total ?? null,
    stale: status !== 'ready',
    status,
    retry: () => setAttempt((value) => value + 1)
  };
}
