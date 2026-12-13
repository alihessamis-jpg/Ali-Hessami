-- LUS thesis study: confounder, contamination and blinded-reading fields.
-- Adds what the proposal's analysis needs to adjust for or exclude:
--   * enrollment: stratified / matched-pair allocation record, usual HD
--     schedule, baseline residual urine, baseline echocardiography
--     (LVEF, LVH, pulmonary hypertension) -- cardiac function is the
--     strongest non-volume determinant of B-lines (Panuccio 2012).
--   * session: interdialytic interval (B-lines rise after the long gap),
--     current respiratory infection / fever (B-lines are not specific),
--     dialysis machine, co-interventions since the last time point,
--     who decided the dry weight and whether they saw the LUS result
--     (control-arm contamination), stored clips + blinded second reader
--     (the investigator is also the operator, so a blinded re-read is the
--     only way to keep outcome assessment blinded), and a primary-analysis
--     exclusion flag.
-- Idempotent: every column is nullable or defaulted; safe to re-run.

alter table public.lus_study_enrollments
    add column if not exists stratum                     text,
    add column if not exists matched_pair                text,
    add column if not exists allocated_by                text,
    add column if not exists usual_hd_schedule           text,
    add column if not exists baseline_residual_urine_ml  numeric,
    add column if not exists baseline_echo_date          date,
    add column if not exists baseline_lvef_pct           numeric,
    add column if not exists baseline_lvh                boolean,
    add column if not exists baseline_pulmonary_htn      boolean;

alter table public.lus_study_sessions
    add column if not exists interdialytic_interval_hours numeric,
    add column if not exists long_interdialytic_interval  boolean,
    add column if not exists current_resp_infection       boolean,
    add column if not exists fever                        boolean,
    add column if not exists dialysis_machine             text,
    add column if not exists cointerventions              jsonb not null default '[]'::jsonb,
    add column if not exists dw_decided_by                text,
    add column if not exists decision_maker_saw_lus       boolean,
    add column if not exists clips_saved                  boolean,
    add column if not exists blinded_reader               text,
    add column if not exists blinded_pre_lus_total        smallint,
    add column if not exists blinded_post_lus_total       smallint,
    add column if not exists excluded_from_primary        boolean,
    add column if not exists exclusion_reasons            jsonb not null default '[]'::jsonb;
