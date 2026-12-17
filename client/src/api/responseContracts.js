import { isChartsData, isCustomChartData } from '../utils/chartContract.js';
import { isDataSummary } from '../utils/dataSummary.js';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const field = value => record(value) && typeof value.id === 'string' && typeof value.type === 'string' &&
  (value.legacy_ids === undefined || (Array.isArray(value.legacy_ids) && value.legacy_ids.every(alias => typeof alias === 'string')));

export const resourceResponse = ({ data }) => record(data) && typeof data.id === 'string' &&
  ['ingested', 'datastore', 'ingestable', 'file-only'].includes(data.query_mode) && record(data.dataset) &&
  (data.ingestion?.fields === undefined || (Array.isArray(data.ingestion.fields) && data.ingestion.fields.every(field)));

export const queryResponse = ({ data, meta }) => record(data) && Array.isArray(data.fields) &&
  data.fields.every(field) && Array.isArray(data.records) && data.records.every(record) &&
  Number.isSafeInteger(data.total) && data.total >= 0 &&
  record(meta) && ['ingested', 'datastore'].includes(meta.query_mode);

// The first rows of a file read before its preparation: text values only.
export const previewResponse = ({ data, meta }) => record(data) && Array.isArray(data.fields) &&
  data.fields.every(field) && Array.isArray(data.records) && data.records.every(record) &&
  typeof data.truncated === 'boolean' && record(meta) && meta.query_mode === 'preview';

// As much of a table as fits, for the in-browser table: rows are arrays in
// field order, and `complete` says whether they are the whole table.
export const rowsResponse = ({ data, meta }) => record(data) && Array.isArray(data.fields) &&
  data.fields.every(field) && Array.isArray(data.rows) &&
  data.rows.every(row => Array.isArray(row) && row.length === data.fields.length) &&
  typeof data.complete === 'boolean' && (data.total === null || (Number.isSafeInteger(data.total) && data.total >= 0)) &&
  record(meta) && ['copy', 'live', 'file'].includes(meta.origin);

export const listResponse = ({ data }) => Array.isArray(data) && data.every(record);

export const datasetResponse = ({ data }) => record(data) && typeof data.id === 'string' &&
  Array.isArray(data.resources) && data.resources.every(resource => record(resource) && typeof resource.id === 'string');

const count = value => Number.isSafeInteger(value) && value >= 0;
const facetValue = value => record(value) && typeof value.value === 'string' && count(value.count) &&
  (value.label === undefined || record(value.label));
const facetGroups = facets => record(facets) &&
  Object.values(facets).every(group => Array.isArray(group) && group.every(facetValue));
export const datasetFacetsResponse = ({ data }) => data === null || (record(data) &&
  count(data.total) && facetGroups(data.facets) &&
  ['level', 'access', 'organization', 'source', 'format', 'keyword'].every(key => Array.isArray(data.facets[key])));
// Counts are optional: older responses omit them and an overloaded API sends null.
export const datasetListResponse = ({ data, meta }) => listResponse({ data }) &&
  (meta === undefined || ((meta.total === undefined || meta.total === null || count(meta.total)) &&
    (meta.facets === undefined || meta.facets === null || facetGroups(meta.facets))));

// The chart engine's answers: see utils/chartContract.js.
export const chartsResponse = ({ data }) => isChartsData(data);
export const customChartResponse = ({ data }) => isCustomChartData(data);
export const insightCardsResponse = ({ data }) => Array.isArray(data);
// A page's summary, or null when there is nothing to say.
export const summaryResponse = ({ data }) => data === null || isDataSummary(data);

export const profileResponse = ({ data }) => record(data) && Array.isArray(data.columns) &&
  data.columns.every(field) && Number.isSafeInteger(data.row_count) && data.row_count >= 0;

export const jobResponse = ({ data }) => record(data) &&
  (typeof data.id === 'number' || typeof data.id === 'string') &&
  ['pending', 'running', 'done', 'failed'].includes(data.status);

export const preparationResponse = envelope => jobResponse(envelope) ||
  (record(envelope.data) && envelope.data.already_loaded === true && envelope.data.id == null);
