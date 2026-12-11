-- C25K "lost week" (Dec 2026, Paul): when an early week is cancelled (usually
-- ice in January), the cohort drops week 5 (the bridge week, a repeat of week 4)
-- and finishes on the original graduation date as the NHS 9-week plan.
-- NULL = no week lost (the normal 10-week programme). 1-5 = the calendar week
-- that was cancelled; later weeks are not allowed (the bridge is already run).
-- Read by the session generator, the members' programme page and the native
-- app (site_settings is readable by anon and authenticated, as before).
ALTER TABLE public.site_settings
  ADD COLUMN IF NOT EXISTS c25k_lost_week smallint
  CHECK (c25k_lost_week IS NULL OR c25k_lost_week BETWEEN 1 AND 5);
