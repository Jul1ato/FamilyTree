import { sourceCitationUrl } from "@/lib/records/source-input";
export const SOURCE_FILTERS=["all","documents","links","references"] as const;
export type SourceFilter=typeof SOURCE_FILTERS[number];
export interface LibrarySource {
  id:string;title:string;citation:string;url:string|null;kind:Exclude<SourceFilter,"all">;
  storagePath:string|null;mime:string|null;peopleCount:number;
  people:Array<{id:string;name:string;citation:string}>;
}
export interface SourceLibrary {items:LibrarySource[];total:number;page:number;pageSize:number;peoplePage:number;peoplePageSize:number}
export interface SourceBootstrap {userId:string;treeId:string;sourceId:string|null;readAt:number;data:SourceLibrary|null;failed:boolean}
export function parseSourceSearch(search:{q?:string;kind?:string;page?:string;peoplePage?:string}){
  const positive=(value:string|undefined)=>Math.min(100000,Math.max(1,Number.parseInt(value ?? "1",10)||1));
  return {query:(search.q ?? "").trim().slice(0,100),kind:SOURCE_FILTERS.includes(search.kind as SourceFilter)?search.kind as SourceFilter:"all" as SourceFilter,
    page:positive(search.page),peoplePage:positive(search.peoplePage)};
}
export function sourceDocumentPath(source:LibrarySource,treeId:string):string|null{
  const path=source.storagePath;
  if(!path || !path.startsWith(`${treeId}/`) || path.split("/").some(part=>!part || part==="." || part===".."))return null;
  return `/api/record-scans/${path.split("/").map(encodeURIComponent).join("/")}`;
}
export function sourceOpenUrl(source:LibrarySource,treeId:string){
  return sourceCitationUrl(source.url,"") ?? sourceDocumentPath(source,treeId);
}
export function sourcePreview(source:LibrarySource,treeId:string){
  return source.mime && ["image/jpeg","image/png","image/webp"].includes(source.mime)?sourceDocumentPath(source,treeId):null;
}

/** Cards show three names. Full linked-person citations belong to details. */
export function compactSourceList(data:SourceLibrary):SourceLibrary {
 return {...data,items:data.items.map(source=>({...source,people:source.people.slice(0,3).map(person=>({...person,citation:""}))}))};
}
