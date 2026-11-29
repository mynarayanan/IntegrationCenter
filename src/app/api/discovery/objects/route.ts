import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const tenantId = request.nextUrl.searchParams.get("tenantId");
  if (!tenantId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)) {
    return NextResponse.json({ error: "A valid tenantId is required." }, { status: 400 });
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

    const { data: hasRole, error: roleError } = await supabase.rpc("has_tenant_role", {
      target_tenant: tenantId,
      allowed_roles: ["owner", "admin", "designer", "operator", "viewer"]
    });
    if (roleError) {
      console.error("discovered_objects_authorization_failed", { code: roleError.code, message: roleError.message });
      return NextResponse.json({ error: "Could not verify workspace permissions." }, { status: 500 });
    }
    if (hasRole !== true) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

    const [{ data: tenant, error: tenantError }, { data, error }] = await Promise.all([
      supabase.from("tenants").select("name").eq("id", tenantId).maybeSingle(),
      supabase.from("discovered_objects")
        .select("id,tenant_id,connector_instance_id,source_object_key,object_name,qualified_name,object_type,description,schema_definition,estimated_row_count,discovery_status,fpna_tags,discovered_at,connector_instances(name,connector_id)")
        .eq("tenant_id", tenantId)
        .order("discovered_at", { ascending: false })
        .limit(500)
    ]);

    if (tenantError || error) {
      if (tenantError) console.error("discovered_objects_tenant_read_failed", { code: tenantError.code, message: tenantError.message });
      if (error) console.error("discovered_objects_read_failed", { code: error.code, message: error.message });
      return NextResponse.json({ error: "Could not load discovered objects. Verify migrations 0003 and 0004." }, { status: 500 });
    }

    const objects = (data ?? []).map((item) => {
      const connection = Array.isArray(item.connector_instances) ? item.connector_instances[0] : item.connector_instances;
      return {
        id: item.id,
        tenantName: tenant?.name ?? "Workspace",
        connectionName: connection?.name ?? "Connection unavailable",
        connectorId: connection?.connector_id ?? null,
        sourceObjectKey: item.source_object_key,
        objectName: item.object_name,
        qualifiedName: item.qualified_name,
        objectType: item.object_type,
        description: item.description,
        schemaDefinition: item.schema_definition,
        estimatedRowCount: item.estimated_row_count,
        discoveryStatus: item.discovery_status,
        fpnaTags: item.fpna_tags ?? [],
        discoveredAt: item.discovered_at
      };
    });

    return NextResponse.json({ objects, tenantName: tenant?.name ?? "Workspace", limit: 500 });
  } catch (error) {
    console.error("discovered_objects_request_failed", {
      message: error instanceof Error ? error.message : "Unknown request failure"
    });
    return NextResponse.json({ error: "Supabase configuration unavailable." }, { status: 503 });
  }
}
