// Build/run with only the dedicated local fixture's configuration.
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const config=JSON.parse(readFileSync(new URL('./fixture-env.json',import.meta.url)));
if(new URL(config.NEXT_PUBLIC_SUPABASE_URL).hostname!=='127.0.0.1')throw new Error('Local fixture required');
for(const file of ['.env','.env.local','.env.production','.env.production.local'])if(existsSync(file))throw new Error(`Remove ${file} from this isolated checkout before benchmarking`);
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/(SUPABASE|UPSTASH|ANTHROPIC|OPENAI|RESEND|QSTASH|CRON_SECRET)/.test(key)));
if(process.argv[2]!=='build' && process.env.PERF_ARCHIVE_FIXTURE==='1')env.NODE_OPTIONS=[env.NODE_OPTIONS??'', '--import='+new URL('./fixture-network.mjs',import.meta.url).pathname].join(' ');
const result=spawnSync('npm',['run',process.argv[2]==='build'?'build':'start'],{stdio:'inherit',env:{...env,...config}});
process.exit(result.status??1);
