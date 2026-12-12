"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Clock3, LoaderCircle, RefreshCw, XCircle } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { createSupabaseBrowserClient, isSupabaseBrowserConfigured } from "@/lib/supabase/client";

type Tenant = { id: string; name: string };
type Job = {
  id: string;
  tenantName: string;
  requestedByName: string;
  connectionId: string;
  connectionName: string;
  connectorId: string | null;
  jobType: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  request: Record<string, unknown> | null;
  resultSummary: Record<string, unknown> | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  attemptCount: number;
  maxAttempts: number;
  availableAt: string | null;
  lockedAt: string | null;
  lockedBy: string | null;
  heartbeatAt: string | null;
};

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function duration(job: Job) {
  if (!job.startedAt) return "—";
  const end = job.completedAt ? new Date(job.completedAt).getTime() : Date.now();
  const seconds = Math.max(0, Math.round((end - new Date(job.startedAt).getTime()) / 1000));
  if (seconds < 60) return seconds + "s";
  return Math.floor(seconds / 60) + "m " + (seconds % 60) + "s";
}

function statusIcon(status: Job["status"]) {
  if (status === "completed") return <CheckCircle2 size={15} />;
  if (status === "failed") return <XCircle size={15} />;
  if (status === "running") return <LoaderCircle size={15} className="spin" />;
  if (status === "queued") return <Clock3 size={15} />;
  return <AlertCircle size={15} />;
}

export default function JobsPage() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const loadJobs = useCallback(async (tenant: string, quiet = false) => {
    if (!tenant) return;
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/discovery/jobs?tenantId=" + encodeURIComponent(tenant), {
        cache: "no-store"
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load execution history.");
      setJobs(body.jobs ?? []);
      setLastUpdated(new Date().toISOString());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load execution history.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseBrowserConfigured()) {
      setLoading(false);
      setError("Supabase must be configured to view live execution history.");
      return;
    }
    let active = true;
    async function loadTenants() {
      try {
        const supabase = createSupabaseBrowserClient();
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError || !user) throw new Error("Sign in to view execution history.");
        const { data, error: membershipError } = await supabase
          .from("tenant_members")
          .select("tenant_id, tenants(id,name)")
          .eq("user_id", user.id);
        if (membershipError) throw new Error("Could not load tenant memberships.");
        const available = (data ?? []).flatMap((row) => {
          const tenant = Array.isArray(row.tenants) ? row.tenants[0] : row.tenants;
          return tenant ? [{ id: tenant.id as string, name: tenant.name as string }] : [];
        });
        if (!active) return;
        setTenants(available);
        if (available.length) {
          setTenantId(available[0].id);
          await loadJobs(available[0].id);
        } else {
          setLoading(false);
        }
      } catch (caught) {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : "Could not load tenant context.");
        setLoading(false);
      }
    }
    void loadTenants();
    return () => { active = false; };
  }, [loadJobs]);

  useEffect(() => {
    if (!tenantId || !autoRefresh) return;
    const timer = window.setInterval(() => { void loadJobs(tenantId, true); }, 10000);
    return () => window.clearInterval(timer);
  }, [tenantId, autoRefresh, loadJobs]);

  const selectedTenant = tenants.find((tenant) => tenant.id === tenantId);

  const counts = useMemo(() => ({
    queued: jobs.filter((job) => job.status === "queued").length,
    running: jobs.filter((job) => job.status === "running").length,
    completed: jobs.filter((job) => job.status === "completed").length,
    failed: jobs.filter((job) => job.status === "failed").length
  }), [jobs]);

  return <>
    <PageHeader eyebrow="WORKSPACE / EXECUTION CONTROL" title="Jobs & Execution Monitor"
      description="Monitor trusted-worker discovery jobs, execution attempts, completion results and failures." />

    {!isSupabaseBrowserConfigured() && <section className="panel" role="alert">
      <h2>Live monitoring unavailable</h2><p className="muted">Configure Supabase and sign in to load tenant execution history.</p>
    </section>}

    {tenantId && <section className="panel job-workspace-context" aria-label="Selected workspace">
      <div className="job-workspace-identity">
        <span className="eyebrow">CURRENT WORKSPACE</span>
        <strong>{selectedTenant?.name ?? "Loading workspace…"}</strong>
      </div>
      {tenants.length > 1 && <label className="job-tenant-select">Switch workspace
        <select value={tenantId} onChange={(event) => {
          setTenantId(event.target.value);
          void loadJobs(event.target.value);
        }}>
          {tenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
        </select>
      </label>}
    </section>}

    <section className="job-monitor-toolbar">
      <div className="job-refresh-meta">
        <span className={autoRefresh ? "status-dot" : "status-dot muted-dot"} />
        <span>{autoRefresh ? "Auto-refresh every 10 seconds" : "Auto-refresh paused"}</span>
        <span className="muted">{lastUpdated ? "Updated " + formatDate(lastUpdated) : "Not yet refreshed"}</span>
      </div>
      <div className="job-actions">
        <label className="job-auto-refresh"><input type="checkbox" checked={autoRefresh} onChange={(event) => setAutoRefresh(event.target.checked)} /> Auto-refresh</label>
        <button type="button" className="secondary-button" onClick={() => void loadJobs(tenantId, true)} disabled={!tenantId || refreshing}>
          <RefreshCw size={15} className={refreshing ? "spin" : ""} /> Refresh
        </button>
      </div>
    </section>

    {error && <section className="panel discovery-error" role="alert">{error}</section>}

    <section className="job-metric-grid" aria-label="Job status summary">
      {([
        ["Queued", counts.queued, "queued"],
        ["Running", counts.running, "running"],
        ["Completed", counts.completed, "completed"],
        ["Failed", counts.failed, "failed"]
      ] as const).map(([label, value, status]) => <article className={"job-metric job-metric-" + status} key={status}>
        <span>{label}</span><strong>{value}</strong>
      </article>)}
    </section>

    <section className="panel job-history-panel">
      <div className="panel-heading">
        <div><span className="eyebrow">LATEST 100 EXECUTIONS</span><h2>Execution history</h2>
          <p className="muted">Includes metadata discovery and future profile jobs for the selected workspace.</p></div>
        <span className="job-total">{jobs.length} jobs</span>
      </div>
      {loading ? <p className="muted">Loading execution history…</p> : jobs.length === 0 ? (
        <div className="empty-state"><h2>No discovery jobs yet</h2><p>Queue a metadata discovery job from your Data Object Explorer connection workflow. New jobs will appear here.</p></div>
      ) : <div className="table-scroll">
        <table className="data-table job-table">
          <thead><tr><th>Job / connection</th><th>Status</th><th>Attempts</th><th>Submitted</th><th>Started</th><th>Duration</th><th>Completed</th></tr></thead>
          <tbody>{jobs.map((job) => <tr key={job.id}>
            <td><strong>{job.jobType.replaceAll("_", " ")}</strong><small className="job-connection">{job.connectionName} · {job.connectorId ?? "connector"}</small><small className="job-id">{job.tenantName || job.requestedByName || "Workspace"}</small></td>
            <td><span className={"job-status job-status-" + job.status}>{statusIcon(job.status)}{job.status}</span></td>
            <td>{job.attemptCount} / {job.maxAttempts}</td>
            <td>{formatDate(job.createdAt)}</td>
            <td>{formatDate(job.startedAt)}</td>
            <td>{duration(job)}</td>
            <td>{formatDate(job.completedAt)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>

    {jobs.some((job) => job.errorMessage || (job.resultSummary && Object.keys(job.resultSummary).length > 0)) &&
      <section className="job-detail-grid">
        {jobs.filter((job) => job.errorMessage || (job.resultSummary && Object.keys(job.resultSummary).length > 0)).map((job) =>
          <article className="panel job-detail-card" key={job.id}>
            <div className="job-detail-heading"><div><span className={"job-status job-status-" + job.status}>{statusIcon(job.status)}{job.status}</span><strong>{job.connectionName}</strong></div><small>{job.tenantName || job.requestedByName || "Workspace"}</small></div>
            {job.errorMessage && <div className="job-error-detail"><strong>Execution error</strong><p>{job.errorMessage}</p></div>}
            {job.resultSummary && Object.keys(job.resultSummary).length > 0 && <div className="job-result-detail"><strong>Result summary</strong><pre>{JSON.stringify(job.resultSummary, null, 2)}</pre></div>}
            {job.status === "running" && <p className="muted job-worker-meta">Worker: {job.lockedBy || "Assigned"} · Last heartbeat: {formatDate(job.heartbeatAt)}</p>}
          </article>
        )}
      </section>
    }
  </>;
}
