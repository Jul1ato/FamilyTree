// Explicit test-only preload; this file is never imported by application code.
import {readFileSync} from 'node:fs';
const config=JSON.parse(readFileSync(new URL('./fixture-env.json',import.meta.url)));
if(new URL(config.NEXT_PUBLIC_SUPABASE_URL).hostname!=='127.0.0.1')throw new Error('Local fixture required');
const record=JSON.parse(readFileSync(new URL('./fixture-record.json',import.meta.url)));
const original=globalThis.fetch;
globalThis.fetch=async function(input,init){
 const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
 if(['api.openai.com','api.anthropic.com'].includes(url.hostname))return Response.json({error:{message:'AI generation disabled in isolated fixture'}},{status:503});
 if(url.hostname==='api.openarch.nl' && url.pathname==='/1.1/records/show.json')return Response.json(record);
 return original(input,init);
};
