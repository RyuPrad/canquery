import { useEffect, useRef, useState } from 'react';
import { fetchDatasetSummary, fetchResourceSummary } from '../api/catalog.js';

// Summaries already read in this tab, so a page that comes back (Back, Forward,
// a remount) draws its section at once instead of after a request.
const CACHE_MAX = 64;
const cache = new Map();
function remember(key, entry) {
  cache.delete(key);
  cache.set(key, entry);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return entry;
}

/** Forgets every summary read in this tab (tests). */
export function clearDataSummaries() {
  cache.clear();
}

/**
 * What's in this data for one resource or dataset page. A direct visit's HTML
 * carries it (`initial`: the summary, or null when there is none); otherwise
 * the page asks once, while `enabled`. `revision` names the table the page
 * shows (a snapshot id, or 'none'), once the page knows it: a summary read for
 * another revision is read again, so a file prepared on the page gains its
 * table. Failures leave the section out: the page works without it.
 * @param {'resource' | 'dataset'} kind
 * @param {string} id
 * @param {object | null | undefined} initial
 * @param {{ enabled?: boolean, revision?: string | null }} [options]
 */
export default function useDataSummary(kind, id, initial, { enabled = true, revision = null } = {}) {
  const key = kind + ':' + id;
  const known = revision === null || revision === undefined ? null : String(revision);
  // The revision when an answer arrives, which may be later than when it was asked for.
  const knownRef = useRef(known);
  useEffect(() => {
    knownRef.current = known;
  }, [known]);
  const [entry, setEntry] = useState(() =>
    initial !== undefined ? remember(key, { summary: initial, revision: known }) : cache.get(key) || null);
  // A summary read before the page knew its revision belongs to the first one it learns.
  useEffect(() => {
    if (entry && entry.revision === null && known !== null) setEntry(remember(key, { ...entry, revision: known }));
  }, [entry, known, key]);
  const stale = !entry || (known !== null && entry.revision !== null && entry.revision !== known);
  useEffect(() => {
    if (!enabled || !id || !stale) return undefined;
    const controller = new AbortController();
    const read = kind === 'dataset' ? fetchDatasetSummary : fetchResourceSummary;
    read(id, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setEntry(remember(key, { summary: value || null, revision: knownRef.current }));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [kind, id, key, enabled, stale]);
  return entry ? entry.summary : null;
}
