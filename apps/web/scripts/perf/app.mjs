// Build/run with only the dedicated local fixture's configuration.
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const config=JSON.parse(readFileSync(new URL('./fixture-env.json',import.meta.url)));
if(new URL(config.NEXT_PUBLIC_SUPABASE_URL).hostname!=='127.0.0.1')throw new Error('Local fixture required');
for(const file of ['.env','.env.local','.env.production','.env.production.local'])if(existsSync(file))throw new Error(`Remove ${file} from this isolated checkout before benchmarking`);
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/(SUPABASE|UPSTASH|ANTHROPIC|OPENAI|RESEND|QSTASH|CRON_SECRET)/.test(key)));
if(process.argv[2]!=='build' && process.env.PERF_ARCHIVE_FIXTURE==='1')env.NODE_OPTIONS=[env.NODE_OPTIONS??'', '--import='+new URL('./fixture-network.mjs',import.meta.url).pathname].join(' ');
if(process.env.PERF_ARCHIVE_FIXTURE==='1'){
 env.OPENAI_API_KEY='local-fixture-never-a-real-key';
 env.RECORDS_RESEARCH_ENABLED='true';
 env.RECORDS_RESEARCH_V2_ENABLED='true';
 env.RECORDS_BRANCH_DISCOVERY_ENABLED='true';
 const redis=JSON.parse(readFileSync(new URL('./fixture-redis.json',import.meta.url)));
 if(redis.UPSTASH_REDIS_REST_URL!=='https://127.0.0.1:55435')throw new Error('Local Redis fixture required');
 Object.assign(env,redis);
}
const appPort=process.env.PERF_APP_PORT??'3001';
if(!['3001','3002'].includes(appPort))throw new Error('Unsupported local fixture app port');
const command=process.argv[2]==='build'?['npm',['run','build']]:[process.execPath,['node_modules/next/dist/bin/next','start','-p',appPort]];
const result=spawnSync(command[0],command[1],{stdio:'inherit',env:{...env,...config}});
process.exit(result.status??1);
