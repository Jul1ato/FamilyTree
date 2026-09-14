"use server";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireVerifiedUser } from "@/lib/supabase/session-user";
import { appOrigin } from "@/lib/app-origin";
import { recordScanUploadRateLimit } from "@/lib/ratelimit";
import { revalidatePath } from "next/cache";
import {
  SOURCE_MAX_BYTES, SourceAttachmentSchema, matchesSourceSignature, sourceMimeExtensions, sourceCitationUrl,
} from "@/lib/records/source-input";
import { z } from "zod";
import { isRecordsConflict } from "@/lib/records/conflict";

const UploadSchema = z.object({
  treeId: z.string().uuid(), personId: z.string().uuid(),
  name: z.string().min(1).max(200).regex(/^[^/\\]+$/),
  mime: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
  size: z.number().int().positive().max(SOURCE_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

/** The browser uploads the original directly to private Storage, avoiding
 * Vercel's request-body limit. This row is a recoverable upload draft. */
export async function prepareSourceUpload(input: unknown) {
  const parsed = UploadSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: parsed.error.issues[0].message };
  const { db: raw, user } = await requireVerifiedUser();
  if (!user) return { ok: false as const, message: "Please sign in." };
  const db = raw as unknown as SupabaseClient;
  const v = parsed.data;
  const [{ data: writable }, { data: visible }, { data: person }, { data: enabled }] = await Promise.all([
    db.rpc("can_write_tree", { t: v.treeId }),
    db.rpc("medical_person_visible", { p_person_id: v.personId }),
    db.from("persons").select("id").eq("id", v.personId).eq("tree_id", v.treeId).maybeSingle(),
    db.rpc("collaboration_enabled", { t: v.treeId }),
  ]);
  if (!writable || !visible || !person || !enabled)
    return { ok: false as const, message: "Editing and History explanations must be available for this person." };
  if (!(await recordScanUploadRateLimit.limit(user.id)).success)
    return { ok: false as const, message: "Too many uploads. Please try again later." };
  const id = crypto.randomUUID();
  const path = `${v.treeId}/source-${id}.${sourceMimeExtensions[v.mime]}`;
  const { error } = await db.from("record_scans").insert({
    id, tree_id: v.treeId, uploaded_by: user.id, storage_path: path,
    mime_type: v.mime, original_file_name: v.name, size_bytes: v.size, sha256: v.sha256,
  });
  if (error) return { ok: false as const, message: "Could not prepare the source upload." };
  return { ok: true as const, scanId: id, storagePath: path };
}

export async function attachPersonSource(input: unknown) {
  const parsed = SourceAttachmentSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: parsed.error.issues[0].message };
  const { db: raw, user } = await requireVerifiedUser();
  if (!user) return { ok: false as const, message: "Please sign in." };
  const db = raw as unknown as SupabaseClient;
  const v = parsed.data;
  let url = v.url;
  let citation = v.citation;
  if (v.scanId) {
    const { data: scan } = await db.from("record_scans")
      .select("storage_path,mime_type,original_file_name,size_bytes,uploaded_by,sha256")
      .eq("id", v.scanId).eq("tree_id", v.treeId).maybeSingle();
    if (!scan || scan.uploaded_by !== user.id)
      return { ok: false as const, message: "Your source upload could not be found." };
    const { data: blob, error } = await db.storage.from("record-scans").download(scan.storage_path);
    if (error || !blob) return { ok: false as const, message: "The upload is incomplete. Retry the upload before saving." };
    if (!blob.size || blob.size > SOURCE_MAX_BYTES || blob.size !== scan.size_bytes)
      return { ok: false as const, message: "The uploaded file size does not match the original." };
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (!matchesSourceSignature(bytes, scan.mime_type))
      return { ok: false as const, message: "The file contents do not match its PDF or image type." };
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (scan.sha256 && scan.sha256 !== sha256)
      return { ok: false as const, message: "The archived source has changed. It needs to be reviewed before reuse." };
    if (!scan.sha256) {
      const { data: verified, error: verifyError } = await db.from("record_scans").update({ sha256 })
        .eq("id", v.scanId).eq("uploaded_by", user.id).is("source_id", null).select("id");
      if (verifyError || verified?.length !== 1)
        return { ok: false as const, message: "Could not verify the source upload." };
    }
    url = `${await appOrigin()}/api/record-scans/${scan.storage_path}`;
    citation += `\nOrigineel bestand: ${scan.original_file_name}; ${blob.size} bytes; SHA-256: ${sha256}.`;
    if (citation.length > 2000)
      return { ok: false as const, message: "Shorten the citation to leave room for the document reference." };
  }
  const { data, error } = await db.rpc("attach_person_source", {
    p_tree: v.treeId, p_person: v.personId, p_operation: v.operationId,
    p_title: v.title, p_citation: citation, p_url: sourceCitationUrl(url,v.locator) ?? url, p_locator: v.locator,
    p_assessment: v.assessment, p_explanation: v.explanation, p_scan: v.scanId,
  });
  if (error) return { ok: false as const, message: error.code === "22023" ? error.message :
    "The source could not be attached. Check editing access and History availability, then retry." };
  const { data: person } = await db.from("persons").select("notes,updated_at").eq("id", v.personId).single();
  revalidatePath(`/t/${v.treeId}/tree/${v.personId}`);
  return { ok: true as const, sourceId: data.sourceId as string, discussionId: data.discussionId as string,
    person: person ? { notes: person.notes as string, updatedAt: person.updated_at as string } : null };
}


const ResearchSchema=z.object({treeId:z.string().uuid(),personId:z.string().uuid(),
  operationId:z.string().uuid(),expectedUpdatedAt:z.string().datetime({offset:true}),
  notes:z.string().max(50000),explanation:z.string().trim().min(1).max(4000)});
export async function savePersonResearch(input:unknown){
  const parsed=ResearchSchema.safeParse(input);
  if(!parsed.success)return {ok:false as const,message:parsed.error.issues[0].message};
  const {db:raw,user}=await requireVerifiedUser();
  if(!user)return {ok:false as const,message:"Please sign in."};
  if(!(await recordScanUploadRateLimit.limit(user.id)).success)
    return {ok:false as const,message:"Too many changes. Please try again later."};
  const db=raw as unknown as SupabaseClient;const v=parsed.data;
  const {data,error}=await db.rpc("save_person_research",{p_tree:v.treeId,p_person:v.personId,
    p_operation:v.operationId,p_expected_updated_at:v.expectedUpdatedAt,p_notes:v.notes,p_explanation:v.explanation});
  if(error)return {ok:false as const,message:isRecordsConflict(error)?"This person changed. Reload the research before saving.":"Could not save the research and History explanation."};
  const {data:person}=await db.from("persons").select("notes,updated_at").eq("id",v.personId).single();
  revalidatePath(`/t/${v.treeId}/tree/${v.personId}`);
  return {ok:true as const,discussionId:data.discussionId as string|null,
    person:person?{notes:person.notes as string,updatedAt:person.updated_at as string}:null};
}
