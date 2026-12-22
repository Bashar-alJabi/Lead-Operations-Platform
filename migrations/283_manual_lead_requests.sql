-- Actor-scoped receipts for creation and the alternative identity review path.
-- Contact identifiers are deliberately not unique across applications.
CREATE TABLE manual_lead_request (
 actor_id uuid NOT NULL REFERENCES user_account(id),
 request_id uuid NOT NULL,
 payload_hash bytea NOT NULL CHECK(octet_length(payload_hash)=32),
 lead_id uuid REFERENCES lead(id),
 review_id uuid REFERENCES source_submission(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(actor_id,request_id),
 CHECK(num_nonnulls(lead_id,review_id)=1)
);

-- Preserve historical values. Missing selections do not satisfy closure.
CREATE OR REPLACE FUNCTION lead_missing_closure_fields(lid uuid,cid uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
BEGIN
 PERFORM fd.id FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
  WHERE cf.campaign_id=cid AND cf.required_stage='CLOSE' ORDER BY fd.id FOR SHARE OF fd,cf;
 RETURN EXISTS(
  SELECT 1 FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
   LEFT JOIN lead_field_value v ON v.field_id=fd.id AND v.lead_id=lid
  WHERE cf.campaign_id=cid AND cf.required_stage='CLOSE' AND cf.active AND fd.active
   AND (v.value IS NULL OR v.value IN ('null'::jsonb,'[]'::jsonb))
 );
END $$;
