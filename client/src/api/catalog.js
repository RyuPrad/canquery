import { getJSON, postJSON } from './client.js';
import { resourceResponse, queryResponse, previewResponse, rowsResponse, listResponse, datasetResponse, datasetListResponse, datasetFacetsResponse, profileResponse, jobResponse, preparationResponse, chartsResponse, customChartResponse, insightCardsResponse, summaryResponse } from './responseContracts.js';
import { normalizeResource } from './resourceEnvelope.js';
import { isInsightCard } from '../utils/chartContract.js';

const DATASET_PARAMS = ['q', 'org', 'format', 'keyword', 'place', 'source', 'level', 'mappable', 'queryable', 'sort', 'lang', 'facets', 'limit', 'cursor'];

// Lists become repeated keys (format=CSV&format=PDF), which the API matches
// as "any of". The fixed order keeps equivalent requests byte-identical.
function datasetPath(path, params) {
  const search = new URLSearchParams();
  for (const key of DATASET_PARAMS) {
    const value = params[key];
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null && item !== '' && item !== false) search.append(key, String(item));
    }
  }
  const query = search.toString();
  return path + (query ? '?' + query : '');
}

export function datasetSearchPath(params = {}) {
  return datasetPath('/web-api/v1/datasets', params);
}

export function searchDatasets(params = {}, options = {}) {
  return getJSON(datasetSearchPath(params), undefined, { ...options, validate: datasetListResponse });
}

export async function fetchDatasetFacets(params, { signal } = {}) {
  const result = await getJSON(datasetPath('/web-api/v1/datasets/search/facets', params), undefined,
    { signal, validate: datasetFacetsResponse });
  return result.data;
}

export function fetchDataset(idOrName) {
  return getJSON('/web-api/v1/datasets/' + encodeURIComponent(idOrName), undefined, { validate: datasetResponse });
}

// What's in this data (server/services/dataSummaries.js) for an in-app visit:
// a direct visit finds it in the page. Resolves to the summary or null.
export async function fetchDatasetSummary(idOrName, options) {
  const result = await getJSON('/web-api/v1/datasets/' + encodeURIComponent(idOrName) + '/summary', undefined, { ...options, validate: summaryResponse });
  return result.data;
}

export async function fetchResourceSummary(id, options) {
  const result = await getJSON('/web-api/v1/resources/' + encodeURIComponent(id) + '/summary', undefined, { ...options, validate: summaryResponse });
  return result.data;
}

export async function fetchResource(id, options) {
  const result = await getJSON('/web-api/v1/resources/' + encodeURIComponent(id), undefined, { ...options, validate: resourceResponse });
  normalizeResource(result.data);
  return result;
}

// `background: true` marks a read the visitor did not ask for (a prefetch, or a
// later read in the same visit): it neither renews the copy nor counts a visit.
export function queryResource(id, { q, filters, sort, limit, offset, group_by, agg, agg_column, bucket, snapshot } = {}, options) {
  const { background, ...rest } = options || {};
  return getJSON('/web-api/v1/resources/' + encodeURIComponent(id) + '/query', { q, filters, sort, limit, offset, group_by, agg, agg_column, bucket, snapshot },
    { ...rest, validate: queryResponse, ...(background ? { headers: { 'X-CanQuery-Read': 'background' } } : {}) });
}

// As much of a table as fits, in one response, for the in-browser table.
export function fetchResourceRows(id, { snapshot, signal } = {}) {
  return getJSON('/web-api/v1/resources/' + encodeURIComponent(id) + '/rows', { snapshot }, { signal, validate: rowsResponse });
}

export function fetchResourcePreview(id, options) {
  return getJSON('/web-api/v1/resources/' + encodeURIComponent(id) + '/preview', undefined, { ...options, validate: previewResponse });
}

export function fetchResourceProfile(id, options = {}) {
  return getJSON('/web-api/v1/resources/' + encodeURIComponent(id) + '/profile', { snapshot: options.snapshot }, { ...options, validate: profileResponse });
}

// The charts of a table, chosen and computed by the chart engine on the rows a
// search and filters leave. `background: true` marks a look the visitor did
// not ask for: it neither renews the copy nor counts a visit.
export function fetchResourceCharts(id, { q, filters, lang, purpose, limit, snapshot } = {}, options) {
  const { background, ...rest } = options || {};
  return getJSON('/web-api/v1/resources/' + encodeURIComponent(id) + '/charts', { q, filters, lang, purpose, limit, snapshot },
    { ...rest, validate: chartsResponse, ...(background ? { headers: { 'X-CanQuery-Read': 'background' } } : {}) });
}

// One chart built by hand: `spec` is the request the custom builder describes.
export function fetchCustomChart(id, spec, { q, filters, lang, snapshot } = {}, options) {
  return getJSON('/web-api/v1/resources/' + encodeURIComponent(id) + '/charts/custom', { spec: JSON.stringify(spec), q, filters, lang, snapshot },
    { ...options, validate: customChartResponse });
}

export function prepareResource(id) {
  return postJSON('/web-api/v1/resources/' + encodeURIComponent(id) + '/prepare', { validate: preparationResponse });
}

export function recordResourceActivity(id, options) {
  return postJSON('/web-api/v1/resources/' + encodeURIComponent(id) + '/activity', { ...options, allowNoContent: true });
}

export function enqueueIngest(id) {
  return postJSON('/web-api/v1/resources/' + encodeURIComponent(id) + '/ingest');
}

export function fetchJob(id, options) {
  return getJSON('/web-api/v1/jobs/' + encodeURIComponent(id), undefined, { ...options, validate: jobResponse });
}

export function fetchOrganizations({ q, place, source, limit, cursor } = {}, options) {
  return getJSON('/web-api/v1/organizations', { q, place, source, limit, cursor }, { ...options, validate: listResponse });
}

export function fetchOrganization(name) {
  return getJSON('/web-api/v1/organizations/' + encodeURIComponent(name));
}

export function fetchPlaces({ q, kind, parent, featured, limit, cursor } = {}) {
  return getJSON('/web-api/v1/places', { q, kind, parent, featured, limit, cursor });
}

export async function fetchFeaturedPlaces() {
  const data = [];
  const seenCursors = new Set();
  let cursor;
  let meta = {};

  do {
    const env = await fetchPlaces({ featured: true, limit: 100, cursor });
    data.push(...(env.data || []));
    meta = env.meta || meta;
    const nextCursor = env.pagination?.nextCursor || null;
    if (nextCursor && seenCursors.has(nextCursor)) {
      throw new Error('Featured place pagination returned a repeated cursor');
    }
    if (nextCursor) seenCursors.add(nextCursor);
    cursor = nextCursor;
  } while (cursor);

  return { data, pagination: { nextCursor: null }, meta };
}

// Every place with open data (the directory's full set), for grouping by province.
export async function fetchAllPlaces() {
  const data = [];
  const seenCursors = new Set();
  let cursor;
  do {
    const env = await fetchPlaces({ limit: 100, cursor });
    data.push(...(env.data || []));
    const nextCursor = env.pagination?.nextCursor || null;
    if (nextCursor && seenCursors.has(nextCursor)) throw new Error('Place pagination returned a repeated cursor');
    if (nextCursor) seenCursors.add(nextCursor);
    cursor = nextCursor;
  } while (cursor);
  return { data, pagination: { nextCursor: null } };
}

export function fetchPlace(idOrSlug, { signal } = {}) {
  return getJSON('/web-api/v1/places/' + encodeURIComponent(idOrSlug), undefined, { signal });
}

export function fetchSources({ place } = {}, options) {
  return getJSON('/web-api/v1/sources', { place }, { ...options, validate: listResponse });
}

export function fetchResourceMap(id, { bbox, zoom, limit, signal } = {}) {
  return getJSON(
    '/web-api/v1/resources/' + encodeURIComponent(id) + '/map',
    { bbox, zoom, limit },
    { signal }
  );
}

export async function fetchRecentlyUnlocked(limit, place) {
  try {
    return await getJSON('/web-api/v1/resources/recently-unlocked', { limit, place });
  } catch {
    return null;
  }
}

export async function fetchTopDownloads(lang = 'en') {
  try {
    return await getJSON('/web-api/v1/insights/top-downloads?lang=' + encodeURIComponent(lang));
  } catch {
    return null;
  }
}

export async function fetchFeatured(lang = 'en', options) {
  try {
    return await getJSON('/web-api/v1/insights/featured?lang=' + encodeURIComponent(lang), undefined, options);
  } catch {
    return null;
  }
}

// The homepage and Insights gallery cards: the chart engine's best card-sized
// chart of each prepared Top 100 table. Cards that do not hold together are
// dropped here, so a page only ever draws whole ones.
export async function fetchInsightCards(lang = 'en', options) {
  const env = await getJSON('/web-api/v1/insights/charts', { lang }, { ...options, validate: insightCardsResponse });
  return { ...env, data: env.data.filter(isInsightCard) };
}

export async function fetchPopular(place) {
  try {
    return await getJSON('/web-api/v1/resources/popular', { place });
  } catch {
    return null;
  }
}

export async function fetchStats() {
  try {
    return await getJSON('/web-api/v1/stats');
  } catch {
    return null;
  }
}

export function fetchBlog({ lang = 'en', place, dataset } = {}) {
  return getJSON('/web-api/v1/blog', { lang, place, dataset });
}

export function fetchBlogArticle(lang, slug) {
  return getJSON('/web-api/v1/blog/' + encodeURIComponent(lang) + '/' + encodeURIComponent(slug));
}
