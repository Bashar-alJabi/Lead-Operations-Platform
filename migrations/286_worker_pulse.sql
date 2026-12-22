CREATE TABLE worker_pulse (
  name text PRIMARY KEY,
  successful boolean NOT NULL,
  finished_at timestamptz NOT NULL
);

-- Queue names and timestamps only. No payloads or recipient data.
CREATE VIEW operation_queue_due AS
SELECT 'background_job' AS name,min(run_after) AS due FROM background_job WHERE status='QUEUED'
UNION ALL
SELECT 'background_job.expired_lease',min(locked_until) FROM background_job WHERE status='RUNNING'
UNION ALL
SELECT 'payment_capture_job' AS name,min(run_after) AS due FROM payment_capture_job WHERE state IN ('QUEUED','RETRY')
UNION ALL
SELECT 'payment_capture_job.expired_lease',min(lease_until) FROM payment_capture_job WHERE state='RUNNING'
UNION ALL
SELECT 'payment_receipt_job' AS name,min(run_after) AS due FROM payment_receipt_job WHERE state IN ('QUEUED','RETRY')
UNION ALL
SELECT 'payment_receipt_job.expired_lease',min(lease_until) FROM payment_receipt_job WHERE state='RUNNING'
UNION ALL
SELECT 'payment_independent_read_job' AS name,min(run_after) AS due FROM payment_independent_read_job WHERE state IN ('QUEUED','RETRY')
UNION ALL
SELECT 'payment_independent_read_job.expired_lease',min(lease_until) FROM payment_independent_read_job WHERE state='RUNNING'
UNION ALL
SELECT 'bank_settlement_job' AS name,min(run_after) AS due FROM bank_settlement_job WHERE state IN ('QUEUED','RETRY')
UNION ALL
SELECT 'bank_settlement_job.expired_lease',min(lease_until) FROM bank_settlement_job WHERE state='RUNNING'
UNION ALL
SELECT 'source_retrieval_job' AS name,min(available_at) AS due FROM source_retrieval_job WHERE state='PENDING'
UNION ALL
SELECT 'source_retrieval_job.expired_lease',min(lease_until) FROM source_retrieval_job WHERE state='RUNNING'
UNION ALL
SELECT 'source_historical_job' AS name,min(available_at) AS due FROM source_historical_job WHERE state='PENDING'
UNION ALL
SELECT 'source_historical_job.expired_lease',min(lease_until) FROM source_historical_job WHERE state='RUNNING'
UNION ALL
SELECT 'ai_initial_job' AS name,min(available_at) AS due FROM ai_initial_job WHERE state='WAITING'
UNION ALL
SELECT 'ai_local_action_queue' AS name,min(available_at) AS due FROM ai_local_action_queue WHERE state='WAITING'
UNION ALL
SELECT 'ai_handoff_sla_queue' AS name,min(next_run_at) AS due FROM ai_handoff_sla_queue WHERE failure_count<5
UNION ALL
SELECT 'conversation_attention_queue' AS name,min(next_run_at) AS due FROM conversation_attention_queue WHERE state='QUEUED'
UNION ALL
SELECT 'automation_match_queue' AS name,min(next_run_at) AS due FROM automation_match_queue WHERE state='QUEUED'
UNION ALL
SELECT 'follow_up_notification_queue' AS name,min(next_run_at) AS due FROM follow_up_notification_queue WHERE state='WAITING'
UNION ALL
SELECT 'lead_export_job' AS name,min(next_run_at) AS due FROM lead_export_job WHERE state='WAITING'
UNION ALL
SELECT 'google_capture_job' AS name,min(next_run_at) AS due FROM google_capture_job WHERE state='WAITING'
UNION ALL
SELECT 'google_capture_job.expired_lease',min(lease_until) FROM google_capture_job WHERE state='RUNNING'
UNION ALL
SELECT 'google_export_job' AS name,min(next_run_at) AS due FROM google_export_job WHERE state='WAITING'
UNION ALL
SELECT 'lead_attention_queue' AS name,min(run_at) AS due FROM lead_attention_queue WHERE state='WAITING'
UNION ALL
SELECT 'operational_notification_queue' AS name,min(run_at) AS due FROM operational_notification_queue WHERE state='WAITING';
