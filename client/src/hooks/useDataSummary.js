import { useEffect, useState } from 'react';
import { fetchDatasetSummary, fetchResourceSummary } from '../api/catalog.js';

/**
 * What's in this data for one resource or dataset page. A direct visit's HTML
 * carries it (`initial`: the summary, or null when there is none); otherwise
 * the page asks once. Failures leave the section out: the page works without it.
 * @param {'resource' | 'dataset'} kind
 * @param {string} id
 * @param {object | null | undefined} initial
 */
export default function useDataSummary(kind, id, initial) {
  const [summary, setSummary] = useState(initial === undefined ? null : initial);
  const fetchIt = initial === undefined;
  useEffect(() => {
    if (!fetchIt || !id) return undefined;
    const controller = new AbortController();
    const read = kind === 'dataset' ? fetchDatasetSummary : fetchResourceSummary;
    read(id, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setSummary(value || null); })
      .catch(() => {});
    return () => controller.abort();
  }, [kind, id, fetchIt]);
  return summary;
}
