ALTER TABLE public.workout_exercises
  ADD COLUMN duration_plan jsonb,
  ADD COLUMN rest_seconds integer NOT NULL DEFAULT 90
    CHECK (rest_seconds >= 0);

ALTER TABLE public.performed_sets
  ADD COLUMN duration_seconds integer
    CHECK (duration_seconds IS NULL OR duration_seconds > 0),
  ADD COLUMN duration_label text;
