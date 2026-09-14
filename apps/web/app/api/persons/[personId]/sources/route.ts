import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSessionUser } from "@/lib/supabase/session-user";
import { personReadRateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export async function GET(_req: NextRequest, { params }: { params: Promise<{ personId: string }> }) {
  const { personId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(personId))
    return NextResponse.json({ error: "invalid person id" }, { status: 400 });
  const { db: raw, user } = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!(await personReadRateLimit.limit(user.id)).success)
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const db = raw as unknown as SupabaseClient;
  const { data: visible, error: visibilityError } = await db.rpc("medical_person_visible", { p_person_id: personId });
  if (visibilityError) return NextResponse.json({ error: "source_lookup_failed" }, { status: 500 });
  if (!visible) return NextResponse.json({ sources: [] }, { headers: { "Cache-Control": "private, no-store" } });
  const { data: person, error: personError } = await db.from("persons").select("research_notes,updated_at").eq("id",personId).maybeSingle();
  if (personError || !person) return NextResponse.json({ error: "source_lookup_failed" }, { status: 500 });
  const { data, error } = await db.from("person_sources")
    .select("note,source:sources!inner(id,title,citation,url)").eq("person_id", personId);
  if (error) return NextResponse.json({ error: "source_lookup_failed" }, { status: 500 });
  return NextResponse.json({ sources: data ?? [], researchNotes: person.research_notes, updatedAt: person.updated_at }, { headers: { "Cache-Control": "private, no-store" } });
}
