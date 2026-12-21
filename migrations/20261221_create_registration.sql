-- Normalized registration table for NJMS Arogya Health Camp 2026.
-- The application keeps this table in sync with every registration and queue change.
CREATE TABLE IF NOT EXISTS public.registration (
  id uuid PRIMARY KEY,
  token integer NOT NULL UNIQUE,
  name text NOT NULL,
  age integer NOT NULL,
  gender text NOT NULL,
  phone text NOT NULL,
  phone_local text NOT NULL DEFAULT '',
  address text NOT NULL,
  specialty text NOT NULL,
  specialties text[] NOT NULL DEFAULT ARRAY[]::text[],
  specialty_labels text[] NOT NULL DEFAULT ARRAY[]::text[],
  department text,
  doctor text,
  slot_id text NOT NULL,
  slot_label text NOT NULL,
  symptoms text NOT NULL DEFAULT '',
  source text NOT NULL,
  status text NOT NULL,
  event_name text NOT NULL DEFAULT 'NJMS Arogya Health Camp 2026',
  event_date text NOT NULL DEFAULT '27 December 2026',
  event_time text NOT NULL DEFAULT '9:00 AM to 2:00 PM',
  event_venue text NOT NULL DEFAULT 'Shri Badi Marwadi Maheshwari Bhavan, Hiwri Nagar, Nagpur',
  created_at timestamptz NOT NULL DEFAULT now(),
  called_at timestamptz,
  completed_at timestamptz,
  absent_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS registration_status_idx ON public.registration (status);
CREATE INDEX IF NOT EXISTS registration_slot_idx ON public.registration (slot_id);
CREATE INDEX IF NOT EXISTS registration_phone_idx ON public.registration (phone);

ALTER TABLE public.registration ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.registration FROM PUBLIC;
