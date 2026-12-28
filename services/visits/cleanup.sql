-- Run with psql -v ON_ERROR_STOP=1 -f cleanup.sql against the Umami database.
BEGIN;
-- Serialize maintenance and keep the byte calculation consistent with collector writes/saves.
LOCK TABLE session_replay, session_replay_saved, heatmap_event IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  aged bigint;
  capped bigint;
  heatmaps bigint;
  total_bytes bigint;
  byte_limit CONSTANT bigint := 2147483648;
BEGIN
  DELETE FROM session_replay r
  WHERE r.created_at < now() - interval '180 days'
    AND NOT EXISTS (
      SELECT 1 FROM session_replay_saved s
      WHERE s.website_id = r.website_id AND s.visit_id = r.visit_id
    );
  GET DIAGNOSTICS aged = ROW_COUNT;

  SELECT coalesce(sum(octet_length(events)), 0) INTO total_bytes FROM session_replay;
  -- The cumulative byte count before each visit identifies the minimal oldest prefix
  -- to remove. The crossing visit is removed whole; saved visits never enter the list.
  WITH unsaved AS (
    SELECT r.website_id, r.visit_id, min(r.created_at) AS oldest,
           sum(octet_length(r.events)) AS bytes
    FROM session_replay r
    WHERE NOT EXISTS (
      SELECT 1 FROM session_replay_saved s
      WHERE s.website_id = r.website_id AND s.visit_id = r.visit_id
    )
    GROUP BY r.website_id, r.visit_id
  ), ordered AS (
    SELECT *, coalesce(sum(bytes) OVER (
      ORDER BY oldest NULLS FIRST, website_id, visit_id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    ), 0) AS bytes_before
    FROM unsaved
  )
  DELETE FROM session_replay r USING ordered o
  WHERE total_bytes > byte_limit AND o.bytes_before < total_bytes - byte_limit
    AND r.website_id = o.website_id AND r.visit_id = o.visit_id;
  GET DIAGNOSTICS capped = ROW_COUNT;

  DELETE FROM heatmap_event WHERE created_at < now() - interval '180 days';
  GET DIAGNOSTICS heatmaps = ROW_COUNT;
  RAISE NOTICE 'Removed replay chunks: % aged, % for size cap; heatmap rows: %', aged, capped, heatmaps;
END $$;
COMMIT;
