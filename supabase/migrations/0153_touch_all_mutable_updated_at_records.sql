-- Keep the modification timestamp truthful on every mutable row that exposes it.

DROP TRIGGER IF EXISTS metric_definitions_touch_updated_at ON public.metric_definitions;
create trigger metric_definitions_touch_updated_at before update on public.metric_definitions
  for each row execute function bsdc.touch_updated_at();

DROP TRIGGER IF EXISTS sla_policies_touch_updated_at ON public.sla_policies;
create trigger sla_policies_touch_updated_at before update on public.sla_policies
  for each row execute function bsdc.touch_updated_at();

DROP TRIGGER IF EXISTS warning_policy_touch_updated_at ON public.warning_policy;
create trigger warning_policy_touch_updated_at before update on public.warning_policy
  for each row execute function bsdc.touch_updated_at();

DROP TRIGGER IF EXISTS security_edge_config_touch_updated_at ON public.security_edge_config;
create trigger security_edge_config_touch_updated_at before update on public.security_edge_config
  for each row execute function bsdc.touch_updated_at();
