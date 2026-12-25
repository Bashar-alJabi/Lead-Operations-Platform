-- One record that keeps failing must not hold back the records behind it. Infrastructure failures are never recorded here.
CREATE TABLE worker_record_failure (
 queue text NOT NULL CHECK(queue ~ '^[A-Z][A-Z0-9_]{1,60}$'),
 record_id text NOT NULL CHECK(length(record_id) BETWEEN 1 AND 200),
 failures integer NOT NULL CHECK(failures BETWEEN 0 AND 5), -- 0: only lost lock races so far, which are never counted
 error_code text NOT NULL CHECK(error_code ~ '^[A-Z][A-Z0-9_]{1,79}$'),
 retry_at timestamptz NOT NULL,
 parked_at timestamptz,
 first_failed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_failed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(queue,record_id),
 CHECK((failures=5)=(parked_at IS NOT NULL))
);
CREATE INDEX worker_record_failure_parked_idx ON worker_record_failure(parked_at) WHERE parked_at IS NOT NULL;
