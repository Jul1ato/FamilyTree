// Independent benchmark repetitions must not inherit a previous robot burst's
// quotas. Only this disposable fixture is accepted; immutable caches stay warm.
import https from 'node:https';
import {readFileSync} from 'node:fs';
export async function resetFixtureLimits(){
 const config=JSON.parse(readFileSync(new URL('./fixture-redis.json',import.meta.url)));
 if(config.UPSTASH_REDIS_REST_URL!=='https://127.0.0.1:55435' || config.UPSTASH_REDIS_REST_TOKEN!=='fixture-only')throw new Error('Disposable loopback Redis required');
 const body=JSON.stringify(['EVAL',"local keys=redis.call('KEYS','ratelimit:*');for _,key in ipairs(keys) do redis.call('DEL',key) end;return #keys",0]);
 await new Promise((resolve,reject)=>{
  const request=https.request(config.UPSTASH_REDIS_REST_URL,{method:'POST',ca:readFileSync(config.NODE_EXTRA_CA_CERTS),headers:{Authorization:'Bearer fixture-only','Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},response=>{
   let raw='';response.on('data',data=>raw+=data);response.on('end',()=>{try{const result=JSON.parse(raw);if(response.statusCode!==200 || result.error)throw new Error('Fixture quota reset failed');resolve();}catch(error){reject(error);}});
  });request.on('error',reject);request.end(body);
 });
}
