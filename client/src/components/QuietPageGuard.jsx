import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { isQuietPath, reloadDocument, siteHasAnalytics } from '../utils/quietPages.js';

const OPENED_QUIET = typeof window !== 'undefined' && isQuietPath(window.location.pathname);

/**
 * When leaving a lookup document, reload so analytics can start normally.
 * On entry, the lookup itself checks for a recorder before drawing any amounts.
 * @param {{ openedQuiet?: boolean }} props
 */
export default function QuietPageGuard({ openedQuiet = OPENED_QUIET }) {
  const { pathname } = useLocation();
  const quiet = isQuietPath(pathname);
  useEffect(() => {
    if (openedQuiet && !quiet && siteHasAnalytics()) reloadDocument();
  }, [openedQuiet, quiet]);
  return null;
}
