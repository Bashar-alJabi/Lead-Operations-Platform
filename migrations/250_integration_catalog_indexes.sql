CREATE INDEX integration_catalog_organization_idx ON integration_connection(organization_id,created_at DESC,id DESC);
CREATE INDEX integration_catalog_branch_idx ON integration_connection(organization_id,branch_id,created_at DESC,id DESC);
CREATE INDEX integration_catalog_history_idx ON audit_log(organization_id,target_id,id DESC)
 WHERE target_type IN ('CONNECTION','AI_CONNECTION','GOOGLE_CONNECTION','EMAIL_CONNECTION','BANK_ACCOUNT','SOURCE_CONNECTION');
