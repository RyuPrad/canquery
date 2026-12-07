import {
  resourceResponse,
  queryResponse,
  datasetResponse,
  listResponse
} from '../api/responseContracts.js';
import { normalizeResource } from '../api/resourceEnvelope.js';
import { isDataSummary } from './dataSummary.js';

// A direct visit to a resource page receives, inside its HTML, the metadata
// envelope and (for the unfiltered table view of a prepared copy) the first
// page of rows that the application would otherwise fetch one after the
// other; a dataset page receives its envelope and both guide lists; a guide
// receives its article and its language's guide list, an index the list. The page
// reads the block once, checks that it answers exactly this URL and record,
// validates it like a fetched response, and removes it so a later navigation
// never reuses stale data.

export const INITIAL_DATA_ID = 'cq-initial';
const VERSION = 1;

// The page's summary (What's in this data): null when the server had nothing
// to say, undefined when the block has none to offer (an older server, or a
// summary this page cannot read), so the page asks for it.
const summaryOf = (payload) =>
  payload.summary === null ? null : isDataSummary(payload.summary) ? payload.summary : undefined;

/** @param {unknown} value @returns {value is Record<string, any>} */
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** @typedef {import('../api/contracts').InitialData} InitialData */

/** Parses the embedded block; null when absent or not what the server would send. @param {Document} [doc] @returns {InitialData | null} */
export function readInitialData(doc = document) {
  const element = doc.getElementById(INITIAL_DATA_ID);
  if (!element) return null;
  let payload;
  try {
    payload = JSON.parse(element.textContent || '');
  } catch {
    return null;
  }
  if (!record(payload) || payload.version !== VERSION || typeof payload.path !== 'string')
    return null;
  if (!record(payload.resource) || !resourceResponse(payload.resource)) return null;
  if (payload.rows !== null && (!record(payload.rows) || !queryResponse(payload.rows))) return null;
  if (payload.page !== null && !Number.isInteger(payload.page)) return null;
  return payload;
}

/**
 * The block's content for this explorer, or null when it answers another URL
 * or resource (the application then fetches as usual).
 * @param {{ id: string, location: { pathname: string, search: string }, doc?: Document }} options
 */
export function takeInitialData({ id, location, doc = document }) {
  const payload = readInitialData(doc);
  if (!payload || payload.path !== location.pathname + location.search) return null;
  if (payload.resource.data.id !== id) return null;
  return {
    resource: { ...payload.resource, data: normalizeResource(payload.resource.data) },
    rows: payload.rows,
    page: payload.page,
    summary: summaryOf(payload)
  };
}

/**
 * A dataset page's block: its envelope and the guide lists in both languages,
 * or null when it answers another URL or dataset, or is not what the server sends.
 * @param {{ idOrName: string, location: { pathname: string, search: string }, doc?: Document }} options
 * @returns {import('../api/contracts').DatasetInitialData | null}
 */
export function takeDatasetInitialData({ idOrName, location, doc = document }) {
  const element = doc.getElementById(INITIAL_DATA_ID);
  if (!element) return null;
  let payload;
  try {
    payload = JSON.parse(element.textContent || '');
  } catch {
    return null;
  }
  if (!record(payload) || payload.version !== VERSION || payload.kind !== 'dataset') return null;
  if (payload.path !== location.pathname + location.search) return null;
  if (!record(payload.dataset) || !datasetResponse(payload.dataset)) return null;
  const { id, name } = payload.dataset.data;
  if (idOrName !== id && idOrName !== name) return null;
  const guides = record(payload.guides) ? payload.guides : {};
  if (!['en', 'fr'].every((lang) => record(guides[lang]) && listResponse(guides[lang])))
    return null;
  return {
    dataset: payload.dataset,
    guides: { en: guides.en, fr: guides.fr },
    summary: summaryOf(payload)
  };
}

/**
 * A guide page's block: the article (none on an index) and the guide list in
 * its language, or null when it answers another URL, language or guide, or is
 * not what the server sends.
 * @param {{ language: string, slug?: string, location: { pathname: string, search: string }, doc?: Document }} options
 * @returns {import('../api/contracts').GuideInitialData | null}
 */
export function takeGuideInitialData({ language, slug, location, doc = document }) {
  const element = doc.getElementById(INITIAL_DATA_ID);
  if (!element) return null;
  let payload;
  try {
    payload = JSON.parse(element.textContent || '');
  } catch {
    return null;
  }
  if (
    !record(payload) ||
    payload.version !== VERSION ||
    payload.kind !== (slug ? 'guide' : 'guides')
  )
    return null;
  if (payload.path !== location.pathname + location.search || payload.lang !== language)
    return null;
  if (!record(payload.guides) || !listResponse(payload.guides)) return null;
  if (!slug) return { article: null, guides: payload.guides.data };
  const article = record(payload.article) ? payload.article.data : null;
  if (!record(article) || article.slug !== slug || article.lang !== language) return null;
  if (typeof article.bodyHtml !== 'string' || !record(article.translations)) return null;
  return { article, guides: payload.guides.data };
}

/** Removes the block; safe to call more than once. @param {Document} [doc] */
export function consumeInitialData(doc = document) {
  doc.getElementById(INITIAL_DATA_ID)?.remove();
}
