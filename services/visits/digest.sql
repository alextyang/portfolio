-- Invoked by digest.py with since, until, window_since and delivered psql variables.
BEGIN READ ONLY;
SET LOCAL TIME ZONE 'UTC';
WITH visits AS MATERIALIZED (
  SELECT e.session_id, e.visit_id, min(e.created_at) AS started_at,
         max(e.created_at) AS ended_at, max(nullif(e.tag, '')) AS tag,
         count(*) AS event_count
  FROM website_event e
  WHERE e.website_id = '033ebf5f-a8ae-4acb-8698-36b0bda6868d'
  GROUP BY e.session_id, e.visit_id
), eligible AS MATERIALIZED (
  -- Use the completion boundary, not the start: visits crossing nine stay whole.
  SELECT v.*, EXISTS (SELECT 1 FROM session_data d WHERE d.session_id=v.session_id
    AND d.data_key='human' AND d.string_value='yes') AS human,
    coalesce((SELECT nullif(d.string_value, '') FROM session_data d
      WHERE d.session_id=v.session_id AND d.data_key='application' LIMIT 1), v.tag) AS company
  FROM visits v
  WHERE v.ended_at + interval '30 minutes' > :'window_since'::timestamptz - interval '1 day'
    AND v.ended_at + interval '30 minutes' <= :'until'::timestamptz
    AND NOT (v.visit_id::text IN (SELECT jsonb_array_elements_text(:'delivered'::jsonb)))
), ranked AS MATERIALIZED (
  SELECT v.*, coalesce((SELECT sum(seconds) FROM (
    SELECT view_number, max(seconds) AS seconds FROM (
      SELECT count(*) FILTER (WHERE e.event_name IS NULL) OVER
        (ORDER BY e.created_at, e.event_id) AS view_number,
        CASE WHEN e.event_name='read' THEN (SELECT max(greatest(0, least(86400, d.number_value)))
          FROM event_data d WHERE d.website_event_id=e.event_id AND d.data_key='seconds') END AS seconds
      FROM (SELECT * FROM website_event e WHERE e.session_id=v.session_id AND e.visit_id=v.visit_id
        ORDER BY e.created_at, e.event_id LIMIT 200) e
    ) reads GROUP BY view_number
  ) views), 0) AS attention
  FROM eligible v WHERE human
), selected AS MATERIALIZED (
  SELECT * FROM (SELECT ranked.*, row_number() OVER (
    PARTITION BY (company IS NOT NULL) ORDER BY attention DESC, started_at, visit_id) AS position
    FROM ranked) r WHERE position <= CASE WHEN company IS NOT NULL THEN 40 ELSE 12 END
), stories AS (
  SELECT v.visit_id, jsonb_build_object(
    'session_id', v.session_id, 'visit_id', v.visit_id, 'started_at', v.started_at,
    'company', left(v.company, 500), 'event_count', v.event_count,
    'city', s.city, 'region', s.region, 'country', s.country,
    'device', s.device, 'os', s.os,
    'previous_at', (SELECT max(p.ended_at) FROM visits p
      WHERE p.ended_at < :'window_since'::timestamptz AND p.visit_id <> v.visit_id
        AND (p.session_id=v.session_id OR (v.company IS NOT NULL AND
          (p.tag=v.company OR EXISTS (SELECT 1 FROM session_data d
            WHERE d.session_id=p.session_id AND d.data_key='application' AND d.string_value=v.company))))),
    'replay', EXISTS (SELECT 1 FROM session_replay r
      WHERE r.website_id=s.website_id AND r.visit_id=v.visit_id),
    'events', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at, x.event_id), '[]'::jsonb)
      FROM (SELECT e.event_id, e.created_at, e.url_path, e.url_query, e.event_name,
        (SELECT coalesce(jsonb_object_agg(d.data_key, coalesce(to_jsonb(d.string_value), to_jsonb(d.number_value))), '{}'::jsonb)
         FROM event_data d WHERE d.website_event_id=e.event_id
           AND d.data_key IN ('mode','seconds','scroll','label','to','on')) AS data
        FROM website_event e WHERE e.session_id=v.session_id AND e.visit_id=v.visit_id
        ORDER BY e.created_at, e.event_id LIMIT 200) x)
  ) AS story FROM selected v JOIN session s ON s.session_id=v.session_id
)
SELECT jsonb_build_object(
  'processed_ids', (SELECT coalesce(jsonb_agg(visit_id ORDER BY visit_id), '[]'::jsonb) FROM eligible WHERE human),
  'retained_ids', (SELECT coalesce(jsonb_agg(visit_id ORDER BY visit_id), '[]'::jsonb) FROM visits v
    WHERE v.visit_id::text IN (SELECT jsonb_array_elements_text(:'delivered'::jsonb))
      AND EXISTS (SELECT 1 FROM session_data d WHERE d.session_id=v.session_id
        AND d.data_key='human' AND d.string_value='yes')
      AND v.ended_at + interval '30 minutes' > :'window_since'::timestamptz - interval '1 day'),
  'human_count', (SELECT count(*) FROM eligible WHERE human),
  'application_count', (SELECT count(*) FROM eligible WHERE human AND company IS NOT NULL),
  'company_counts', (SELECT coalesce(jsonb_object_agg(company, visits), '{}'::jsonb)
    FROM (SELECT company, count(*) AS visits FROM eligible WHERE human AND company IS NOT NULL GROUP BY company) c),
  'bot_count', (SELECT count(*) FROM eligible WHERE NOT human AND ended_at + interval '30 minutes' > :'window_since'::timestamptz),
  'visits', (SELECT coalesce(jsonb_agg(story ORDER BY visit_id), '[]'::jsonb) FROM stories)
);
COMMIT;
