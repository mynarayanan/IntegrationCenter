import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WRITE_ROLES = ["owner", "admin", "designer", "operator"];
const READ_ROLES = [...WRITE_ROLES, "viewer"];
const TYPES = ["fact_dimension", "mapping", "hierarchy", "reference", "lookup", "derived_from", "other"];
const CARDINALITIES = ["one_to_one", "one_to_many", "many_to_one", "many_to_many", "unknown"];
const STATUSES = ["suggested", "confirmed", "rejected"];

async function authorize(tenantId: string, write = false) {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  const { data: allowed, error } = await supabase.rpc("has_tenant_role", {
    target_tenant: tenantId, allowed_roles: write ? WRITE_ROLES : READ_ROLES
  });
  if (error) {
    console.error("object_relationship_authorization_failed", { code: error.code, message: error.message });
    return { response: NextResponse.json({ error: "Could not verify workspace permissions." }, { status: 500 }) };
  }
  if (allowed !== true) return { response: NextResponse.json({ error: "Forbidden." }, { status: 403 }) };
  return { supabase, user };
}

function validTenant(request: NextRequest) {
  const tenantId = request.nextUrl.searchParams.get("tenantId");
  return tenantId && UUID.test(tenantId) ? tenantId : null;
}

export async function GET(request: NextRequest) {
  const tenantId = validTenant(request);
  if (!tenantId) return NextResponse.json({ error: "A valid tenantId is required." }, { status: 400 });
  try {
    const auth = await authorize(tenantId);
    if (auth.response) return auth.response;
    const { data, error } = await auth.supabase!
      .from("discovered_object_relationships")
      .select("id,tenant_id,source_object_id,target_object_id,relationship_type,cardinality,status,label,join_definition,evidence,confidence,created_at,updated_at")
      .eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(1000);
    if (error) {
      console.error("object_relationships_read_failed", { code: error.code, message: error.message });
      return NextResponse.json({ error: "Could not load object relationships. Verify migration 0006." }, { status: 500 });
    }
    return NextResponse.json({ relationships: data ?? [] });
  } catch (error) {
    console.error("object_relationships_get_failed", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ error: "Relationship service unavailable." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || !UUID.test(body.tenantId ?? "") ||
        !UUID.test(body.sourceObjectId ?? "") || !UUID.test(body.targetObjectId ?? "") ||
        body.sourceObjectId === body.targetObjectId ||
        !TYPES.includes(body.relationshipType) || !CARDINALITIES.includes(body.cardinality) ||
        typeof body.label !== "string" || body.label.trim().length > 160) {
      return NextResponse.json({ error: "Provide valid tenant, distinct source and target objects, relationship type, cardinality and label." }, { status: 400 });
    }
    const auth = await authorize(body.tenantId, true);
    if (auth.response) return auth.response;
    const supabase = auth.supabase!;
    const { data: objects, error: objectError } = await supabase.from("discovered_objects")
      .select("id").eq("tenant_id", body.tenantId).in("id", [body.sourceObjectId, body.targetObjectId]);
    if (objectError || objects?.length !== 2) return NextResponse.json({ error: "Both objects must exist in the selected workspace." }, { status: 400 });
    const joinDefinition = body.joinDefinition && typeof body.joinDefinition === "object" && !Array.isArray(body.joinDefinition) ? body.joinDefinition : {};
    const evidence = body.evidence && typeof body.evidence === "object" && !Array.isArray(body.evidence) ? body.evidence : {};
    const confidence = body.confidence === null || body.confidence === undefined ? null : Number(body.confidence);
    if (confidence !== null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 1)) {
      return NextResponse.json({ error: "Confidence must be between 0 and 1." }, { status: 400 });
    }
    const { data, error } = await supabase.from("discovered_object_relationships").insert({
      tenant_id: body.tenantId, source_object_id: body.sourceObjectId, target_object_id: body.targetObjectId,
      relationship_type: body.relationshipType, cardinality: body.cardinality,
      status: "suggested", label: body.label.trim() || null, join_definition: joinDefinition,
      evidence, confidence, created_by: auth.user!.id
    }).select("*").single();
    if (error) {
      if (error.code === "23505") return NextResponse.json({ error: "This relationship already exists." }, { status: 409 });
      console.error("object_relationship_create_failed", { code: error.code, message: error.message });
      return NextResponse.json({ error: "Could not create relationship. Verify migration 0006." }, { status: 500 });
    }
    return NextResponse.json({ relationship: data }, { status: 201 });
  } catch (error) {
    console.error("object_relationships_post_failed", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || !UUID.test(body.tenantId ?? "") ||
        !UUID.test(body.relationshipId ?? "") || !STATUSES.includes(body.status)) {
      return NextResponse.json({ error: "Valid tenantId, relationshipId and status are required." }, { status: 400 });
    }
    const auth = await authorize(body.tenantId, true);
    if (auth.response) return auth.response;
    const { data, error } = await auth.supabase!.from("discovered_object_relationships")
      .update({ status: body.status, updated_at: new Date().toISOString() })
      .eq("tenant_id", body.tenantId).eq("id", body.relationshipId)
      .select("*").maybeSingle();
    if (error) {
      console.error("object_relationship_update_failed", { code: error.code, message: error.message });
      return NextResponse.json({ error: "Could not update relationship." }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: "Relationship not found." }, { status: 404 });
    return NextResponse.json({ relationship: data });
  } catch (error) {
    console.error("object_relationships_patch_failed", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
}
