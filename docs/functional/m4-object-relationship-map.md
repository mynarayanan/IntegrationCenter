# M4 additional task: FP&A Object Relationship Map

## Objective
Provide a reusable, connector-independent relationship model and visual map showing how discovered objects combine into an FP&A data model.

## Example
A GL transaction extract may link to Account Mapping, Entity Hierarchy, Cost Centre Master, Currency Rates and Reporting Structure. Each node remains an independently discovered object under its connection; relationships connect objects across one or more connections within the same tenant.

## Relationship semantics
- Types: fact_dimension, mapping, hierarchy, reference, lookup, derived_from, other.
- Cardinality: one_to_one, one_to_many, many_to_one, many_to_many, unknown.
- Status: suggested, confirmed, rejected.
- Evidence: join keys, matching-column evidence, source metadata, confidence and explanation.
- Suggested relationships must never be presented as confirmed until an authorized user confirms them.

## Data model
Migration 0006 introduces public.discovered_object_relationships with tenant ownership, source/target discovered-object foreign keys, relationship type, cardinality, status, join definition, evidence, confidence and audit timestamps. RLS limits reads to tenant members and writes to owner/admin/designer/operator roles. Both endpoint objects must belong to the same tenant.

## Delivery sequence
1. Persist relationship definitions and enforce tenant integrity (migration 0006).
2. Add authenticated tenant-scoped GET/POST/PATCH APIs.
3. Add Object Relationship Map view to Data Object Explorer.
4. Render object nodes and directional relationship edges; distinguish suggested, confirmed and rejected links.
5. Allow authorized users to add, confirm, edit and reject relationships.
6. Add relationship validation: no self-links, no cross-tenant links, duplicate relationship prevention and visible join-key definitions.
7. Add tests for tenant isolation, relationship lifecycle, graph rendering and empty states.

## Initial acceptance criteria
- A connection can own multiple discovered objects; a relationship can connect objects from different connections within the same tenant.
- Each object appears once per map view; each relationship is represented as an edge.
- Users can filter by connection, object category, relationship type and status.
- Suggested links are visually distinct from confirmed links.
- Selecting an edge exposes relationship type, cardinality, join keys, evidence and confidence.
- Empty maps and disconnected objects are handled without errors.
- No UUIDs are used as primary user-facing labels; business object names and connection names are displayed.

## Scope boundary
The first map release visualizes and manages explicitly stored relationships. Automated relationship inference and data-level referential-integrity testing are subsequent profiling capabilities, not assumptions made by the map.
