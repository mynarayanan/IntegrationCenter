import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const DISCOVERY_ROLES = ["owner", "admin", "designer", "operator"];

function logSupabaseError(event: string, error: {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
}) {
  // Never log access tokens, cookies, connector configuration, or secret values.
  console.error(event, {
    code: error.code,
    message: error.message,
    details: error.details,
    hint: error.hint
  });
}


export async function GET(request: NextRequest) {
  const tenantId = request.nextUrl.searchParams.get("tenantId");
  if (!tenantId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)) {
    return NextResponse.json({ error: "A valid tenantId is required." }, { status: 400 });
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      if (authError) logSupabaseError("discovery_jobs_authentication_failed", authError);
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { data: hasRole, error: roleError } = await supabase.rpc("has_tenant_role", {
      target_tenant: tenantId,
      allowed_roles: ["owner", "admin", "designer", "operator", "viewer"]
    });
    if (roleError) {
      logSupabaseError("discovery_jobs_authorization_check_failed", roleError);
      return NextResponse.json({ error: "Could not verify tenant permissions." }, { status: 500 });
    }
    if (hasRole !== true) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const [{ data: tenant, error: tenantError }, { data: profile }] = await Promise.all([
      supabase.from("tenants").select("name").eq("id", tenantId).maybeSingle(),
      supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle()
    ]);
    if (tenantError) {
      logSupabaseError("discovery_jobs_tenant_name_read_failed", tenantError);
      return NextResponse.json({ error: "Could not load workspace details." }, { status: 500 });
    }

    const { data, error } = await supabase
      .from("discovery_jobs")
      .select("id,tenant_id,connector_instance_id,requested_by,job_type,status,request,result_summary,error_message,created_at,started_at,completed_at,attempt_count,max_attempts,available_at,locked_at,locked_by,heartbeat_at,connector_instances(name,connector_id)")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      logSupabaseError("discovery_jobs_read_failed", error);
      return NextResponse.json({ error: "Could not load execution history." }, { status: 500 });
    }

    const jobs = (data ?? []).map((job) => {
      const connection = Array.isArray(job.connector_instances)
        ? job.connector_instances[0]
        : job.connector_instances;
      return {
        id: job.id,
        tenantId: job.tenant_id,
        tenantName: tenant?.name ?? "Workspace",
        requestedByName: job.requested_by === user.id ? (profile?.display_name?.trim() || user.email || "Current user") : "Workspace member",
        connectionId: job.connector_instance_id,
        connectionName: connection?.name ?? "Connection unavailable",
        connectorId: connection?.connector_id ?? null,
        jobType: job.job_type,
        status: job.status,
        request: job.request,
        resultSummary: job.result_summary,
        errorMessage: job.error_message,
        createdAt: job.created_at,
        startedAt: job.started_at,
        completedAt: job.completed_at,
        attemptCount: job.attempt_count,
        maxAttempts: job.max_attempts,
        availableAt: job.available_at,
        lockedAt: job.locked_at,
        lockedBy: job.locked_by,
        heartbeatAt: job.heartbeat_at
      };
    });

    return NextResponse.json({ jobs, limit: 100 });
  } catch (error) {
    console.error("discovery_jobs_read_request_failed", {
      message: error instanceof Error ? error.message : "Unknown request failure"
    });
    return NextResponse.json({ error: "Supabase configuration unavailable." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      typeof body.tenantId !== "string" ||
      typeof body.connectionId !== "string"
    ) {
      return NextResponse.json(
        { error: "tenantId and connectionId are required." },
        { status: 400 }
      );
    }

    const jobType = body.jobType === "profile" ? "profile" : "metadata_discovery";
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error: authError
    } = await supabase.auth.getUser();

    if (authError || !user) {
      if (authError) logSupabaseError("discovery_authentication_failed", authError);
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    // Use the SECURITY DEFINER helper so the authorization check is not masked
    // by tenant_members RLS visibility. The same helper is used by the DB policies.
    const { data: hasRole, error: roleError } = await supabase.rpc("has_tenant_role", {
      target_tenant: body.tenantId,
      allowed_roles: DISCOVERY_ROLES
    });

    if (roleError) {
      logSupabaseError("discovery_authorization_check_failed", roleError);
      return NextResponse.json(
        { error: "Could not verify tenant permissions. Check server logs." },
        { status: 500 }
      );
    }

    if (hasRole !== true) {
      return NextResponse.json({ error: "Insufficient role." }, { status: 403 });
    }

    const { data: connection, error: connectionError } = await supabase
      .from("connector_instances")
      .select("id,tenant_id,status")
      .eq("id", body.connectionId)
      .eq("tenant_id", body.tenantId)
      .maybeSingle();

    if (connectionError) {
      logSupabaseError("discovery_connection_lookup_failed", connectionError);
      return NextResponse.json(
        { error: "Could not verify the connection. Check server logs." },
        { status: 500 }
      );
    }

    if (!connection || connection.status !== "active") {
      return NextResponse.json(
        { error: "An active connection in this tenant is required." },
        { status: 400 }
      );
    }

    const { data, error: insertError } = await supabase
      .from("discovery_jobs")
      .insert({
        tenant_id: body.tenantId,
        connector_instance_id: body.connectionId,
        requested_by: user.id,
        job_type: jobType,
        request: { requestedFrom: "data-object-explorer" }
      })
      .select("id,tenant_id,connector_instance_id,job_type,status,created_at")
      .single();

    if (insertError) {
      logSupabaseError("discovery_job_insert_failed", insertError);
      return NextResponse.json(
        { error: "Could not queue discovery job. Check server logs and database policies." },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { job: data, execution: "queued_for_trusted_worker" },
      { status: 202 }
    );
  } catch (error) {
    console.error("discovery_job_request_failed", {
      message: error instanceof Error ? error.message : "Unknown request failure"
    });
    return NextResponse.json(
      { error: "Invalid request or Supabase configuration unavailable." },
      { status: 400 }
    );
  }
}
