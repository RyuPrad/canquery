-- One queue owner probes a portal after its cooldown. Its other maps keep
-- their own retry dates, attempts and last published versions.
SET LOCAL lock_timeout = '3s';
CREATE TABLE public.map_source_cooldowns (
    source_id text PRIMARY KEY REFERENCES public.catalog_sources(id) ON DELETE CASCADE,
    retry_at timestamptz NOT NULL,
    needs_probe boolean NOT NULL DEFAULT true
);

-- Carry over any pending publisher backoff from the previous worker. Do not
-- retry historical failures or touch their receipts.
INSERT INTO public.map_source_cooldowns (source_id, retry_at)
SELECT s.id, max(j.next_attempt_at)
FROM public.map_index_jobs j
JOIN public.resources r ON r.id = j.resource_id
JOIN public.catalog_sources s ON s.id = r.raw->>'source_id'
WHERE j.status = 'pending' AND j.failure_code = 'MAP_SOURCE_UNAVAILABLE'
GROUP BY s.id;

-- Shared by the worker, API and independent observer. Keep the elapsed
-- cooldown after a successful probe so the waiting maps' clocks stay true.
-- A changed version gets a new next_attempt_at. An unchanged sync does not.
CREATE VIEW public.map_job_schedule AS
SELECT j.resource_id, j.status, j.failure_code, j.created_at, j.claimed_at,
       j.heartbeat_at, j.finished_at, portal.source_id,
       coalesce(c.needs_probe, false) AS needs_probe,
       greatest(j.next_attempt_at, c.retry_at) AS eligible_at
FROM public.map_index_jobs j
-- Bound resource lookups to pending jobs. The observer also reads this view
-- with an empty queue, when it needs no catalogue reads at all.
LEFT JOIN LATERAL (
    SELECT r.raw->>'source_id' AS source_id
    FROM public.resources r
    WHERE j.status = 'pending' AND r.id = j.resource_id
    LIMIT 1
) portal ON true
LEFT JOIN public.map_source_cooldowns c ON c.source_id = portal.source_id;
