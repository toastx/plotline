-- Variants were cut to heat, hairline and report; fold any other stored value into heat.
update charts
set spec = jsonb_set(spec, '{variant}', '"heat"')
where spec ? 'variant' and coalesce(spec->>'variant', '') not in ('heat', 'hairline', 'report');
