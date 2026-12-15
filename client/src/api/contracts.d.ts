export interface Field {
  id: string;
  type: string;
  original_label?: string;
  legacy_ids?: string[];
}

export interface ApiEnvelope<T = unknown> {
  data: T;
  pagination?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}

export interface ApiRequestOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  allowNoContent?: boolean;
  validate?: (body: ApiEnvelope) => boolean;
}

export interface ApiErrorBody {
  error?: string;
  hint?: string;
  retry_after?: number;
  code?: string;
  download_url?: string;
  failure_reason?: string;
}

export interface RowPage {
  fields: Field[];
  records: Record<string, unknown>[];
  total: number;
  mode: string;
}

export interface ResourceHint {
  queryMode: string | null;
  snapshotId: string | null;
  mapped: boolean;
}

export interface InitialData {
  version: number;
  path: string;
  page: number | null;
  resource: ApiEnvelope<Record<string, any>>;
  rows: ApiEnvelope<Record<string, any>> | null;
  /** What's in this data (server/services/dataSummary.js); absent from older pages. */
  summary?: Record<string, any> | null;
}

export interface DatasetInitialData {
  dataset: ApiEnvelope<Record<string, any>>;
  guides: { en: ApiEnvelope<Record<string, any>[]>; fr: ApiEnvelope<Record<string, any>[]> };
  /** What's in this data; undefined when the page should ask for it. */
  summary?: Record<string, any> | null;
}

export interface GuideInitialData {
  article: Record<string, any> | null;
  guides: Record<string, any>[];
}

export type ResourceView = 'table' | 'chart' | 'map';
export interface ResourceUrlState {
  q: string;
  columnFilters: Record<string, string>;
  sort: string | null;
  page: number;
  view: ResourceView;
}

export type FailureReason = 'invalid_file' | 'upstream_unavailable' | 'capacity' | 'temporary';
export type PreparationPhase =
  | 'idle'
  | 'requesting'
  | 'pending'
  | 'running'
  | 'waiting'
  | 'failed'
  | 'unavailable';
export interface PreparationState {
  jobId: string | number | null;
  phase: PreparationPhase;
  retryAt: number | null;
  failureReason: FailureReason | null;
  attempt: number;
}
export type PreparationEvent =
  | {
      type:
        | 'SOURCE_CHANGED'
        | 'READY_COPY'
        | 'JOB_COMPLETED'
        | 'JOB_GONE'
        | 'ADMISSION_STARTED'
        | 'RETRY_DUE';
    }
  | { type: 'METADATA_FAILED' | 'JOB_FAILED'; retryAt: number; reason: unknown }
  | { type: 'JOB_ADOPTED'; jobId: string | number }
  | {
      type: 'ADMISSION_REJECTED';
      phase: PreparationPhase;
      retryAt: number | null;
      reason: unknown;
    };

export type CatalogLevel = 'federal' | 'provincial' | 'municipal';
export type CatalogSort = 'relevance' | 'updated' | 'title' | 'title_desc';
export type CatalogListKey = 'org' | 'format' | 'keyword' | 'source' | 'level';
export interface CatalogSearchState {
  q: string;
  org: string[];
  format: string[];
  keyword: string[];
  source: string[];
  level: string[];
  place: string;
  mappable: boolean;
  queryable: boolean;
  sort: CatalogSort;
}
export interface CatalogFacetValue {
  value: string;
  count: number;
  label?: { en: string | null; fr: string | null };
}
export type CatalogFacetGroup =
  | 'level'
  | 'access'
  | 'organization'
  | 'source'
  | 'format'
  | 'keyword';
export type CatalogFacets = Partial<Record<CatalogFacetGroup, CatalogFacetValue[]>>;
