-- Milestone 4: reusable discovered-object relationships for FP&A data models.
-- Apply after migrations 0001 through 0005.

create table if not exists public.discovered_object_relationships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  source_object_id uuid not null references public.discovered_objects(id) on delete cascade,
  target_object_id uuid not null references public.discovered_objects(id) on delete cascade,
  relationship_type text not null default 'other'
    check (relationship_type in (
      'fact_dimension','mapping','hierarchy','reference','lookup','derived_from','other'
    )),
  cardinality text not null default 'unknown'
    check (cardinality in ('one_to_one','one_to_many','many_to_one','many_to_many','unknown')),
  status text not null default 'suggested'
    check (status in ('suggested','confirmed','rejected')),
  label text,
  join_definition jsonb not null default '{}'::jsonb,
  evidence jsonb not null default '{}'::jsonb,
  confidence numeric(5,4) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint discovered_object_relationships_distinct_objects
    check (source_object_id <> target_object_id),
  constraint discovered_object_relationships_same_tenant
    check (tenant_id is not null)
);

create unique index if not exists uq_discovered_object_relationship
  on public.discovered_object_relationships
    (tenant_id, source_object_id, target_object_id, relationship_type);

create index if not exists idx_object_relationships_tenant
  on public.discovered_object_relationships (tenant_id, status, created_at desc);
create index if not exists idx_object_relationships_source
  on public.discovered_object_relationships (source_object_id);
create index if not exists idx_object_relationships_target
  on public.discovered_object_relationships (target_object_id);

alter table public.discovered_object_relationships enable row level security;

drop policy if exists "tenant members read object relationships"
  on public.discovered_object_relationships;
create policy "tenant members read object relationships"
on public.discovered_object_relationships
for select to authenticated
using (public.is_tenant_member(tenant_id));

drop policy if exists "design roles create object relationships"
  on public.discovered_object_relationships;
create policy "design roles create object relationships"
on public.discovered_object_relationships
for insert to authenticated
with check (
  public.has_tenant_role(
    tenant_id,
    array['owner','admin','designer','operator']::public.tenant_role[]
  )
  and exists (
    select 1 from public.discovered_objects source_object
    join public.discovered_objects target_object
      on target_object.id = target_object_id
    where source_object.id = source_object_id
      and source_object.tenant_id = discovered_object_relationships.tenant_id
      and target_object.tenant_id = discovered_object_relationships.tenant_id
  )
  and (created_by is null or created_by = (select auth.uid()))
);

drop policy if exists "design roles update object relationships"
  on public.discovered_object_relationships;
create policy "design roles update object relationships"
on public.discovered_object_relationships
for update to authenticated
using (
  public.has_tenant_role(
    tenant_id,
    array['owner','admin','designer','operator']::public.tenant_role[]
  )
)
with check (
  public.has_tenant_role(
    tenant_id,
    array['owner','admin','designer','operator']::public.tenant_role[]
  )
);

comment on table public.discovered_object_relationships is
  'Tenant-scoped directed relationships between discovered data objects. Suggested links remain distinct from user-confirmed relationships.';
