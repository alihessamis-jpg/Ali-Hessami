-- LUS thesis: inclusion age widened to < 20 years (supervisor's decision,
-- Dec 2026) and the consent item reworded (patients aged 18-19 sign their own
-- consent). Renames the two criteria inside the stored inclusion lists so
-- already-enrolled patients keep their ticks. Idempotent.

update public.lus_study_enrollments
set inclusion_criteria = (
  select coalesce(jsonb_agg(
    case v #>> '{}'
      when 'Age < 18 years' then to_jsonb('Age < 20 years'::text)
      when 'Written informed consent from parent / legal guardian'
        then to_jsonb('Written informed consent (parent / guardian; the patient if ≥ 18 years)'::text)
      else v
    end), '[]'::jsonb)
  from jsonb_array_elements(inclusion_criteria) v
)
where inclusion_criteria @> '["Age < 18 years"]'::jsonb
   or inclusion_criteria @> '["Written informed consent from parent / legal guardian"]'::jsonb;
