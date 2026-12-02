CREATE INDEX ai_runtime_inference_expired_idx ON ai_runtime_inference_attempt(created_at,operation_id) WHERE state='PREPARED';
