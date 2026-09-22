// Loopback-only stand-in for the deployed CDN's response compression. No cache.
// Keep streaming SSR: flush each upstream chunk instead of buffering the page.
import http from 'node:http';
import {createGzip,constants} from 'node:zlib';
const beforePort=process.env.PERF_COMPARE_BEFORE_PORT;
if(beforePort && beforePort!=='3002')throw new Error('Comparison app must use loopback port 3002');
const server=http.createServer((request,response)=>{
 const upstream=http.request({hostname:'127.0.0.1',port:beforePort && request.headers['x-perf-variant']==='before'?3002:3001,path:request.url,method:request.method,headers:{...request.headers,'accept-encoding':'identity'}},incoming=>{
  const headers={...incoming.headers,'x-perf-transport':'loopback-gzip'};
  // Production CSP permits HTTPS Supabase; the isolated gateway uses HTTP.
  if(headers['content-security-policy'])headers['content-security-policy']=String(headers['content-security-policy']).replaceAll('https://127.0.0.1:55433','http://127.0.0.1:55433');
  const compress=request.method!=='HEAD' && incoming.statusCode!==204 && incoming.statusCode!==304 && !headers['content-encoding'] && /(?:json|javascript|text\/|image\/svg)/i.test(String(headers['content-type'])) && /\bgzip\b/.test(request.headers['accept-encoding']??'');
  if(compress){delete headers['content-length'];headers['content-encoding']='gzip';headers.vary=[headers.vary,'Accept-Encoding'].filter(Boolean).join(', ');}
  response.writeHead(incoming.statusCode??502,headers);
  if(compress){const gzip=createGzip({level:6,flush:constants.Z_SYNC_FLUSH});incoming.pipe(gzip).pipe(response);gzip.on('error',()=>response.destroy());}
  else incoming.pipe(response);
  response.on('close',()=>incoming.destroy());
 });
 upstream.on('error',error=>{
  console.error('LOOPBACK_UPSTREAM_ERROR',JSON.stringify({path:request.url?.split('?')[0],code:error.code,reusedSocket:upstream.reusedSocket,responseStarted:response.headersSent}));
  if(!response.headersSent)response.writeHead(502);response.end();
 });
 request.pipe(upstream);request.on('aborted',()=>upstream.destroy());
});
server.listen(3000,'127.0.0.1',()=>console.log('Local compression proxy http://127.0.0.1:3000 -> 127.0.0.1:3001'));
process.on('SIGTERM',()=>{server.closeAllConnections();server.close(()=>process.exit(0));});
