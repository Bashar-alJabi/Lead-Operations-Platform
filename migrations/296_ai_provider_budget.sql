-- The provider counts hidden reasoning inside the output limit, so the former 16384 ceiling can be too small for a
-- reasoning model. The effort is optional: NULL keeps the model's own default, because accepted values differ per model.
ALTER TABLE ai_model_profile DROP CONSTRAINT ai_model_profile_max_output_tokens_check;
ALTER TABLE ai_model_profile ADD CONSTRAINT ai_model_profile_max_output_tokens_check CHECK(max_output_tokens BETWEEN 128 AND 32768);
ALTER TABLE ai_model_profile ADD COLUMN reasoning_effort text
  CHECK(reasoning_effort IN ('none','minimal','low','medium','high','xhigh','max'));
ALTER TABLE ai_runtime_inference_attempt DROP CONSTRAINT ai_runtime_inference_attempt_output_tokens_check;
ALTER TABLE ai_runtime_inference_attempt ADD CONSTRAINT ai_runtime_inference_attempt_output_tokens_check CHECK(output_tokens BETWEEN 128 AND 32768);
