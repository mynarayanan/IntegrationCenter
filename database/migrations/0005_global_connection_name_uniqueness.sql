-- Milestone 4 follow-up: enforce globally unique connection names.
-- Names are compared case-insensitively and ignore leading/trailing whitespace.
-- Scope is global across all tenants and connector types.

-- Precondition: resolve any existing normalized-name duplicates before applying.
CREATE UNIQUE INDEX IF NOT EXISTS uq_connector_instances_global_name
  ON public.connector_instances (lower(btrim(name)));

COMMENT ON INDEX public.uq_connector_instances_global_name IS
  'Global case-insensitive unique connection name; compares lower(trim(name)) across all tenants and connector types.';
