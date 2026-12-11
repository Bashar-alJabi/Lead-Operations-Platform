CREATE OR REPLACE FUNCTION staff_messaging_template_copy(parts jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN jsonb_typeof(parts)='array' THEN CASE WHEN
   upper(parts->0->>'type')='BODY' AND jsonb_typeof(parts->0->'text')='string'
   AND length(trim(parts->0->>'text')) BETWEEN 1 AND 1024 AND (parts->0->>'text') !~ '[{}]'
   AND (jsonb_array_length(parts)=1 OR (jsonb_array_length(parts)=2
     AND upper(parts->1->>'type')='BUTTONS' AND jsonb_typeof(parts->1->'buttons')='array'
     AND CASE WHEN jsonb_typeof(parts->1->'buttons')='array' THEN jsonb_array_length(parts->1->'buttons')=1 ELSE false END
     AND parts->1->'buttons'->0->>'type'='URL'
     AND parts->1->'buttons'->0->>'url' ~ '^https://[a-zA-Z0-9.:-]+/#notice=\{\{1\}\}$'))
  THEN parts->0->>'text' END END
$$;
