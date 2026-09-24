import "server-only";
import sharp from "sharp";
import { unstable_cache } from "next/cache";
import { serviceSupabase } from "@/lib/supabase/service";
/** Call only after authorizing the exact row with the caller's RLS client.
 * Immutable object paths and current access scope isolate the encoded cache. */
export async function authorizedThumbnail(bucket:"person-photos"|"record-scans"|"album-photos",path:string,userId:string,accessScope:string){
 const width=bucket==="record-scans"?768:512;
 const encoded=await unstable_cache(async()=>{
  const {data,error}=await serviceSupabase().storage.from(bucket).createSignedUrl(path,3600);
  if(error||!data?.signedUrl)throw new Error("image_unavailable");
  const original=await fetch(data.signedUrl,{signal:AbortSignal.timeout(15000),cache:"no-store"});
  if(!original.ok)throw new Error("image_unavailable");
  return (await sharp(Buffer.from(await original.arrayBuffer()),{limitInputPixels:40_000_000})
   .rotate().resize({width,height:width*3/4,fit:"inside",withoutEnlargement:true}).jpeg({quality:78}).toBuffer()).toString("base64");
 },["authorized-thumbnail-v1",bucket,userId,accessScope,path],{revalidate:300})();
 return new Uint8Array(Buffer.from(encoded,"base64"));
}
