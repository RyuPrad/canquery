-- Rebuildable readings of pinned tables only. The snapshot pointer can
-- change in place, so readers check its revision independently of the FKs.
SET LOCAL lock_timeout = '3s';

CREATE TABLE public.prepared_summary_cache (
    resource_id text PRIMARY KEY
        REFERENCES public.pinned_resources(resource_id) ON DELETE CASCADE
        REFERENCES public.ingested_resources(resource_id) ON DELETE CASCADE,
    -- Hard bound even if two API processes overlap during a restart.
    slot smallint NOT NULL UNIQUE CHECK (slot BETWEEN 1 AND 500),
    revision text NOT NULL CHECK (revision ~ '^[a-f0-9]{64}$'),
    settings text NOT NULL CHECK (length(settings) BETWEEN 1 AND 100),
    summary jsonb NOT NULL CHECK (octet_length(summary::text) <= 65536
        AND (jsonb_typeof(summary) = 'object' AND summary->>'origin' = 'prepared'
        AND jsonb_typeof(summary->'columns') = 'array') IS TRUE),
    computed_at timestamptz NOT NULL DEFAULT now()
);
