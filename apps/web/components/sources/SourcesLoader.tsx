"use client";
import { notFound, useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { useQueryScope, useSessionQuery } from "@/lib/query/provider";
import { QueryError, readJson } from "@/lib/query/store";
import { useLocale } from "@/lib/i18n/context";
import { parseSourceSearch, type SourceBootstrap, type SourceLibrary } from "@/lib/sources/library";
import { SourcesWorkspace, SourceDetails } from "./SourcesWorkspace";
export function SourcesLoader({treeId,sourceId=null,search,bootstrap}:{treeId:string;sourceId?:string|null;search:{q?:string;kind?:string;page?:string;peoplePage?:string};bootstrap?:SourceBootstrap}){
 const {locale}=useLocale();
 const currentSearch=useSearchParams();
 const parsed=parseSourceSearch(currentSearch?Object.fromEntries(currentSearch):search);
 const scope=useQueryScope();
 const initial=bootstrap?.userId===scope?.userId && bootstrap?.treeId===treeId && bootstrap?.sourceId===sourceId
  && JSON.stringify(parsed)===JSON.stringify(parseSourceSearch(search))?bootstrap:undefined;
 const initialFailed=initial?.failed===true;
 const params=new URLSearchParams({q:parsed.query,kind:parsed.kind,page:String(parsed.page),peoplePage:String(parsed.peoplePage),...(sourceId?{source:sourceId}:{})}).toString();
 const loader=useCallback((signal:AbortSignal)=>readJson<SourceLibrary>(`/api/trees/${treeId}/sources?${params}`,signal),[treeId,params]);
 const result=useSessionQuery("sources",{sourceId,...parsed},loader,true,initial?.data??undefined,initial?.readAt);
 if(result.error instanceof QueryError && result.error.status===404)notFound();
 const retry=locale==="nl"?"Opnieuw proberen":locale==="pl"?"Spróbuj ponownie":"Try again";
 const failed=!result.data&&(!!result.error||initialFailed);
 if(!result.data&&!failed)return <main className="mx-auto max-w-7xl p-8" aria-busy="true"><div role="status" className="h-8 w-48 animate-pulse rounded bg-neutral-100"/><div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{Array.from({length:8},(_,i)=><div key={i} className="aspect-[4/3] animate-pulse rounded-xl bg-neutral-100"/>)}</div></main>;
 return <div data-perf-refreshing={result.refreshing}>
  {sourceId?<SourceDetails treeId={treeId} sourceId={sourceId} data={result.data??null} failed={failed}/>:<SourcesWorkspace treeId={treeId} data={result.data??null} failed={failed} query={parsed.query} kind={parsed.kind} page={parsed.page}/>}
  {(!!result.error||initialFailed&&!result.data)&&<p role="status" className="px-8 pb-6"><button type="button" className="underline" onClick={()=>void result.refresh()}>{retry}</button></p>}
 </div>;
}
