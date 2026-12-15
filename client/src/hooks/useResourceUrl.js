import { useState, useRef, useEffect, useCallback } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import useDebouncedValue from './useDebouncedValue.js';
import { readResourceUrl, writeResourceUrl } from '../utils/resourceExplorerState.js';

export default function useResourceUrl(navigationKey, defaultView = 'table') {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const [initial] = useState(() => readResourceUrl(searchParams));
  const [q, setQ] = useState(initial.q);
  const [columnFilters, setColumnFilters] = useState(initial.columnFilters);
  const [sort, setSort] = useState(initial.sort);
  const [page, setPage] = useState(initial.page);
  // A reviewed map opens at its canonical address. An explicit tab or any
  // saved table state still wins, even while the metadata is arriving.
  const [chosenView, setView] = useState(() =>
    ['view', 'q', 'cf', 'sort', 'page'].some((key) => searchParams.has(key)) ? initial.view : null
  );
  const view = chosenView ?? defaultView ?? 'table';
  const debouncedQ = useDebouncedValue(q, 250);
  const debouncedFilters = useDebouncedValue(columnFilters, 250);
  const resetArmed = useRef(false);
  // Filters and sort renamed to new column ids (a file's columns once its
  // prepared copy arrives) keep the page: the visitor changed nothing.
  const renamed = useRef(
    /** @type {{ from: Record<string, string>, to: Record<string, string>, sort: string | null } | null} */ (
      null
    )
  );
  useEffect(() => {
    // Preserve the page in a newly opened link. Subsequent edits start at zero.
    if (!resetArmed.current) {
      resetArmed.current = true;
      return;
    }
    const rename = renamed.current;
    if (
      rename &&
      sort === rename.sort &&
      (debouncedFilters === rename.to || debouncedFilters === rename.from)
    ) {
      if (debouncedFilters === rename.to) renamed.current = null;
      return;
    }
    renamed.current = null;
    setPage(0);
  }, [debouncedQ, debouncedFilters, sort]);
  /** @param {Record<string, string>} nextFilters @param {string | null} nextSort */
  const rename = useCallback(
    (nextFilters, nextSort) => {
      renamed.current = { from: columnFilters, to: nextFilters, sort: nextSort };
      setColumnFilters(nextFilters);
      setSort(nextSort);
    },
    [columnFilters]
  );
  useEffect(() => {
    if (!defaultView) return;
    const next = writeResourceUrl(
      searchParams,
      { q: debouncedQ, columnFilters: debouncedFilters, sort, page, view },
      defaultView
    );
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, {
        replace: true,
        state: { ...location.state, resourceExplorerKey: navigationKey }
      });
    }
  }, [
    debouncedQ,
    debouncedFilters,
    sort,
    page,
    view,
    defaultView,
    searchParams,
    setSearchParams,
    location.state,
    navigationKey
  ]);
  return {
    q,
    setQ,
    columnFilters,
    setColumnFilters,
    renameColumns: rename,
    sort,
    setSort,
    page,
    setPage,
    view,
    implicitView: chosenView === null,
    setView,
    debouncedQ,
    debouncedFilters
  };
}
