ALTER TABLE lead_export_job ADD COLUMN format text NOT NULL DEFAULT 'CSV'
 CHECK (format IN ('CSV','XLSX'));
