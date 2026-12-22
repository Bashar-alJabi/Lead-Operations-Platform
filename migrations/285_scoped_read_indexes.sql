-- PostgreSQL 18. Match the deterministic Unicode expression used by the scoped query.
CREATE INDEX contact_unicode_prefix_idx ON contact
  (organization_id,(lower(normalize(name,NFKC) COLLATE pg_catalog.pg_unicode_fast)) text_pattern_ops);
