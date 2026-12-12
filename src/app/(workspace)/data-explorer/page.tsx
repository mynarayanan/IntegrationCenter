"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Database, FileSpreadsheet, Search, UploadCloud, AlertTriangle, CheckCircle2, RefreshCw, ChevronDown, ChevronUp } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { createSupabaseBrowserClient, isSupabaseBrowserConfigured } from "@/lib/supabase/client";
import { profileCsv, type CsvProfile } from "@/lib/discovery/profile-csv";

type Tenant = { id: string; name: string };
type ObjectRelationship = {
  id: string; source_object_id: string; target_object_id: string;
  relationship_type: string; cardinality: string; status: "suggested" | "confirmed" | "rejected";
  label: string | null; join_definition: Record<string, unknown>; evidence: Record<string, unknown>;
  confidence: number | null;
};
type DiscoveredObject = {
  id: string;
  tenantName: string;
  connectionName: string;
  connectorId: string | null;
  sourceObjectKey: string;
  objectName: string;
  qualifiedName: string | null;
  objectType: string;
  description: string | null;
  schemaDefinition: Array<Record<string, unknown>> | Record<string, unknown>;
  estimatedRowCount: number | null;
  discoveryStatus: string;
  fpnaTags: string[];
  discoveredAt: string;
};

function displayRows(value: number | null) {
  if (value === null || value === undefined) return "Row count not provided";
  return Number(value).toLocaleString() + " rows";
}

function schemaColumns(value: DiscoveredObject["schemaDefinition"]) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    const columns = (value as Record<string, unknown>).columns;
    if (Array.isArray(columns)) return columns as Array<Record<string, unknown>>;
  }
  return [];
}

export default function DataExplorerPage() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [objects, setObjects] = useState<DiscoveredObject[]>([]);
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("All sources");
  const [fileName, setFileName] = useState("");
  const [profile, setProfile] = useState<CsvProfile | null>(null);
  const [error, setError] = useState("");
  const [objectsError, setObjectsError] = useState("");
  const [loadingObjects, setLoadingObjects] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedObject, setExpandedObject] = useState<string | null>(null);
  const [relationships, setRelationships] = useState<ObjectRelationship[]>([]);
  const [relationshipError, setRelationshipError] = useState("");
  const [relationshipBusy, setRelationshipBusy] = useState(false);
  const [sourceObjectId, setSourceObjectId] = useState("");
  const [targetObjectId, setTargetObjectId] = useState("");
  const [relationshipType, setRelationshipType] = useState("mapping");
  const [cardinality, setCardinality] = useState("many_to_one");
  const [relationshipLabel, setRelationshipLabel] = useState("");

  const loadObjects = useCallback(async (tenant: string, quiet = false) => {
    if (!tenant) return;
    if (quiet) setRefreshing(true);
    else setLoadingObjects(true);
    setObjectsError("");
    try {
      const response = await fetch("/api/discovery/objects?tenantId=" + encodeURIComponent(tenant), { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load discovered objects.");
      setObjects(body.objects ?? []);
    } catch (caught) {
      setObjectsError(caught instanceof Error ? caught.message : "Could not load discovered objects.");
    } finally {
      setLoadingObjects(false);
      setRefreshing(false);
    }
  }, []);

  const loadRelationships = useCallback(async (tenant: string) => {
    if (!tenant) {
      setRelationships([]);
      return;
    }
    setRelationshipError("");
    try {
      const response = await fetch(
        "/api/discovery/relationships?tenantId=" + encodeURIComponent(tenant),
        { cache: "no-store" }
      );
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load object relationships.");
      setRelationships(body.relationships ?? []);
    } catch (caught) {
      setRelationshipError(caught instanceof Error ? caught.message : "Could not load object relationships.");
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseBrowserConfigured()) {
      setObjectsError("Supabase must be configured to view live discovered objects.");
      return;
    }
    let active = true;
    async function loadTenants() {
      try {
        const supabase = createSupabaseBrowserClient();
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError || !user) throw new Error("Sign in to view discovered objects.");
        const { data, error: membershipError } = await supabase
          .from("tenant_members")
          .select("tenant_id, tenants(id,name)")
          .eq("user_id", user.id);
        if (membershipError) throw new Error("Could not load workspace memberships.");
        const available = (data ?? []).flatMap((row) => {
          const tenant = Array.isArray(row.tenants) ? row.tenants[0] : row.tenants;
          return tenant ? [{ id: tenant.id as string, name: tenant.name as string }] : [];
        });
        if (!active) return;
        setTenants(available);
        if (available.length) {
          setTenantId(available[0].id);
          await Promise.all([loadObjects(available[0].id), loadRelationships(available[0].id)]);
        }
      } catch (caught) {
        if (active) setObjectsError(caught instanceof Error ? caught.message : "Could not load workspace context.");
      }
    }
    void loadTenants();
    return () => { active = false; };
  }, [loadObjects, loadRelationships]);

  const sourceFiltered = useMemo(() => objects.filter((item) =>
    source === "All sources" ||
    (item.connectorId ?? "").toLowerCase().includes(source.toLowerCase()) ||
    item.connectionName.toLowerCase().includes(source.toLowerCase())
  ), [objects, source]);

  const filtered = useMemo(() => sourceFiltered.filter((item) =>
    item.objectName.toLowerCase().includes(search.toLowerCase()) ||
    (item.qualifiedName ?? "").toLowerCase().includes(search.toLowerCase()) ||
    item.connectionName.toLowerCase().includes(search.toLowerCase()) ||
    item.fpnaTags.join(" ").toLowerCase().includes(search.toLowerCase())
  ), [sourceFiltered, search]);

  async function createRelationship() {
    if (!tenantId || !sourceObjectId || !targetObjectId || sourceObjectId === targetObjectId) return;
    setRelationshipBusy(true); setRelationshipError("");
    try {
      const response = await fetch("/api/discovery/relationships", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, sourceObjectId, targetObjectId, relationshipType, cardinality, label: relationshipLabel })
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not create relationship.");
      setRelationshipLabel("");
      await loadRelationships(tenantId);
    } catch (caught) {
      setRelationshipError(caught instanceof Error ? caught.message : "Could not create relationship.");
    } finally { setRelationshipBusy(false); }
  }

  async function updateRelationshipStatus(relationshipId: string, status: ObjectRelationship["status"]) {
    setRelationshipBusy(true); setRelationshipError("");
    try {
      const response = await fetch("/api/discovery/relationships", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, relationshipId, status })
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not update relationship.");
      await loadRelationships(tenantId);
    } catch (caught) {
      setRelationshipError(caught instanceof Error ? caught.message : "Could not update relationship.");
    } finally { setRelationshipBusy(false); }
  }

  const objectName = (id: string) => objects.find((item) => item.id === id)?.objectName ?? "Object unavailable";
  const relationshipObjects = objects.filter((item) =>
    relationships.some((rel) => rel.source_object_id === item.id || rel.target_object_id === item.id)
  );

  async function handleFile(file?: File) {
    setError(""); setProfile(null); setFileName("");
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) { setError("For this release, upload a CSV file. XLSX profiling will be added with the workbook parser."); return; }
    if (file.size > 10 * 1024 * 1024) { setError("File exceeds the 10 MB browser profiling limit."); return; }
    try {
      const result = profileCsv(await file.text());
      setProfile(result); setFileName(file.name);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not profile file."); }
  }

  return <>
    <PageHeader eyebrow="DISCOVERY & PROFILING" title="Data Object Explorer" description="Inspect objects discovered by the trusted worker, assess their metadata and profile uploaded CSV extracts." />

    <section className="panel discovery-toolbar">
      <div className="discovery-search"><Search size={16}/><input aria-label="Search objects" placeholder="Search object, connection or FP&A tag" value={search} onChange={(e) => setSearch(e.target.value)}/></div>
      <select aria-label="Filter by source" value={source} onChange={(e) => setSource(e.target.value)}>
        {["All sources","excel-csv","rest-api","snowflake","oracle-cloud-epm","anaplan","ibm-tm1","board"].map((s) => <option key={s}>{s}</option>)}
      </select>
      {tenants.length > 1 && <select aria-label="Select workspace" value={tenantId} onChange={(e) => {
        setTenantId(e.target.value);
        void loadObjects(e.target.value);
        void loadRelationships(e.target.value);
      }}>{tenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}</select>}
      <button type="button" className="secondary-button" onClick={() => { void loadObjects(tenantId, true); void loadRelationships(tenantId); }} disabled={!tenantId || refreshing}>
        <RefreshCw size={14} className={refreshing ? "spin" : ""}/> Refresh
      </button>
    </section>

    {objectsError && <section className="panel discovery-error" role="alert">{objectsError}</section>}

    <section className="discovery-live-summary">
      <div><span className="eyebrow">LIVE DISCOVERY RESULTS</span><strong>{tenants.find((tenant) => tenant.id === tenantId)?.name ?? "Workspace"}</strong></div>
      <span>{loadingObjects ? "Loading…" : filtered.length + " of " + sourceFiltered.length + " discovered objects"}</span>
    </section>

    <section className="panel relationship-map-panel">
      <div className="panel-heading">
        <div><span className="eyebrow">FP&A DATA MODEL</span><h2>Object Relationship Map</h2>
          <p className="muted">Connect discovered objects into a reusable finance data model. Suggested links require review before they become confirmed.</p></div>
        <Database size={24}/>
      </div>
      {relationshipError && <p className="discovery-error" role="alert">{relationshipError}</p>}
      <div className="relationship-create-form">
        <select aria-label="Source object" value={sourceObjectId} onChange={(e) => setSourceObjectId(e.target.value)}>
          <option value="">Select source object</option>
          {objects.map((item) => <option key={item.id} value={item.id}>{item.objectName} · {item.connectionName}</option>)}
        </select>
        <select aria-label="Relationship type" value={relationshipType} onChange={(e) => setRelationshipType(e.target.value)}>
          <option value="mapping">Mapping</option><option value="fact_dimension">Fact → Dimension</option>
          <option value="hierarchy">Hierarchy</option><option value="reference">Reference</option>
          <option value="lookup">Lookup</option><option value="derived_from">Derived from</option><option value="other">Other</option>
        </select>
        <select aria-label="Target object" value={targetObjectId} onChange={(e) => setTargetObjectId(e.target.value)}>
          <option value="">Select target object</option>
          {objects.filter((item) => item.id !== sourceObjectId).map((item) => <option key={item.id} value={item.id}>{item.objectName} · {item.connectionName}</option>)}
        </select>
        <select aria-label="Relationship cardinality" value={cardinality} onChange={(e) => setCardinality(e.target.value)}>
          <option value="many_to_one">Many to one</option><option value="one_to_many">One to many</option>
          <option value="one_to_one">One to one</option><option value="many_to_many">Many to many</option><option value="unknown">Unknown</option>
        </select>
        <input aria-label="Relationship label" placeholder="Business label (optional)" value={relationshipLabel} onChange={(e) => setRelationshipLabel(e.target.value)}/>
        <button type="button" className="primary-button" disabled={relationshipBusy || !sourceObjectId || !targetObjectId || sourceObjectId === targetObjectId} onClick={() => void createRelationship()}>Add suggested relationship</button>
      </div>
      <div className="relationship-map-summary">
        <span>{relationshipObjects.length} connected objects</span><span>{relationships.length} relationships</span>
        <span>{relationships.filter((r) => r.status === "confirmed").length} confirmed</span>
        <span>{relationships.filter((r) => r.status === "suggested").length} suggested</span>
      </div>
      {relationships.length > 0 ? <div className="relationship-map-content">
        <div className="relationship-node-list">
          <h3>Objects in this model</h3>
          {relationshipObjects.map((item) => <article className="relationship-node" key={item.id}>
            <Database size={16}/><div><strong>{item.objectName}</strong><small>{item.connectionName} · {item.objectType}</small></div>
          </article>)}
        </div>
        <div className="relationship-edge-list">
          <h3>Relationships</h3>
          {relationships.map((rel) => <article className="relationship-edge" key={rel.id}>
            <div className="relationship-edge-title"><strong>{objectName(rel.source_object_id)}</strong><span aria-label="relates to">→</span><strong>{objectName(rel.target_object_id)}</strong></div>
            <div className="relationship-edge-meta">
              <span>{rel.label || rel.relationship_type.replaceAll("_", " ")}</span>
              <span>{rel.cardinality.replaceAll("_", " ")}</span>
              <span className={"readiness-pill readiness-" + rel.status}>{rel.status}</span>
            </div>
            {Object.keys(rel.join_definition ?? {}).length > 0 && <small>Join: {JSON.stringify(rel.join_definition)}</small>}
            {rel.confidence !== null && <small>Confidence: {Math.round(rel.confidence * 100)}%</small>}
            {rel.status !== "confirmed" && <div className="relationship-actions">
              <button type="button" className="secondary-button" disabled={relationshipBusy} onClick={() => void updateRelationshipStatus(rel.id, "confirmed")}>Confirm</button>
              <button type="button" className="secondary-button" disabled={relationshipBusy} onClick={() => void updateRelationshipStatus(rel.id, "rejected")}>Reject</button>
            </div>}
            {rel.status === "rejected" && <small>Rejected relationship — retained for audit.</small>}
          </article>)}
        </div>
      </div> : <div className="relationship-empty">
        <Database size={24}/><strong>No relationships defined yet</strong>
        <p>Add a relationship between two discovered objects. Objects remain independent and can belong to different connections in this workspace.</p>
      </div>}
    </section>

    <section className="discovery-grid">
      {loadingObjects && objects.length === 0 && <div className="panel empty-state">Loading discovered objects…</div>}
      {!loadingObjects && filtered.map((item) => {
        const columns = schemaColumns(item.schemaDefinition);
        const expanded = expandedObject === item.id;
        return <article className="panel discovery-card" key={item.id}>
          <div className="discovery-card-top"><span className="discovery-object-icon"><Database size={18}/></span><span className={"readiness-pill readiness-" + item.discoveryStatus}>{item.discoveryStatus}</span></div>
          <div className="eyebrow">{item.connectionName} · {item.connectorId ?? "source"}</div>
          <h2>{item.objectName}</h2>
          {item.qualifiedName && <p className="discovery-qualified-name">{item.qualifiedName}</p>}
          <p>{item.description || "No description supplied by the source connector."}</p>
          <div className="discovery-meta"><span>{item.objectType}</span><strong>{displayRows(item.estimatedRowCount)}</strong></div>
          <div className="tag-list">{item.fpnaTags.map((tag) => <span key={tag}>{tag}</span>)}</div>
          <button type="button" className="discovery-expand-button" onClick={() => setExpandedObject(expanded ? null : item.id)}>
            {expanded ? <ChevronUp size={14}/> : <ChevronDown size={14}/>} {expanded ? "Hide metadata" : "Inspect metadata"} · {columns.length} columns
          </button>
          {expanded && <div className="discovery-schema">
            {columns.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Column</th><th>Type</th><th>Nullable / details</th></tr></thead><tbody>
              {columns.map((column, index) => <tr key={String(column.name ?? column.column_name ?? index)}>
                <td>{String(column.name ?? column.column_name ?? "Unnamed")}</td>
                <td>{String(column.type ?? column.data_type ?? column.dataType ?? "Unknown")}</td>
                <td>
                  {column.nullCount !== undefined
                    ? `${String(column.nullCount)} null · ${String(column.nullPercent ?? 0)}% · ${String(column.distinctCount ?? 0)} distinct${column.candidateKey === true ? " · Candidate key" : ""}`
                    : String(column.nullable ?? column.is_nullable ?? "Not profiled")}
                </td>
              </tr>)}
            </tbody></table></div> : <p className="muted">The connector did not return a column-level schema for this object.</p>}
            <p className="muted discovery-object-timestamp">Discovered {new Date(item.discoveredAt).toLocaleString()} · Source key: {item.sourceObjectKey}</p>
          </div>}
        </article>;
      })}
      {!loadingObjects && !objectsError && filtered.length === 0 && <div className="panel empty-state">
        <h2>{objects.length === 0 ? "No live objects discovered yet" : "No matching objects"}</h2>
        <p>{objects.length === 0 ? "Run metadata discovery from an active connection. Completed worker results will appear here." : "Adjust the search or source filter."}</p>
      </div>}
    </section>

    <section className="panel csv-profiler">
      <div className="panel-heading"><div><span className="eyebrow">LOCAL FILE PROFILING</span><h2>Profile a CSV extract</h2><p className="muted">The file is processed in your browser; its contents are not uploaded to the server.</p></div><FileSpreadsheet size={25}/></div>
      <label className="upload-zone"><UploadCloud size={22}/><strong>Choose a CSV file</strong><span>Maximum 10 MB · 100,000 rows · 250 columns</span><input type="file" accept=".csv,text/csv" onChange={(e) => void handleFile(e.target.files?.[0])}/></label>
      {error && <p className="discovery-error" role="alert">{error}</p>}
      {profile && <div className="profile-results">
        <div className="profile-summary"><strong>{fileName}</strong><span>{profile.rowCount.toLocaleString()} rows · {profile.columnCount} columns</span></div>
        <div className="discovery-meta"><strong>{profile.findings.length} finding(s)</strong><span><CheckCircle2 size={14}/> Local profile complete</span></div>
        <div className="table-scroll"><table className="data-table"><thead><tr><th>Column</th><th>Type</th><th>Blank</th><th>Distinct</th><th>Repeated</th><th>Sample</th></tr></thead><tbody>
          {profile.columns.map((column) => <tr key={column.name}><td>{column.name}</td><td>{column.inferredType}</td><td>{column.nullCount}</td><td>{column.distinctCount}</td><td>{column.duplicateCount}</td><td>{column.sampleValues.join(", ")}</td></tr>)}
        </tbody></table></div>
        {profile.findings.length > 0 && <ul className="finding-list">{profile.findings.slice(0, 20).map((finding) => <li key={finding}>{finding}</li>)}</ul>}
      </div>}
    </section>
  </>;
}
