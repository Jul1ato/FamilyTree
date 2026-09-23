"use client";
import Link from "next/link";
import {useCallback,useEffect} from "react";
import {useQueryScope,useSessionQuery,useSessionViewState} from "@/lib/query/provider";
import {readJson} from "@/lib/query/store";
import {useLocale} from "@/lib/i18n/context";
import {Dialog} from "@/components/ui/Dialog";
import type {Albums,AlbumBootstrap} from "@/lib/albums/types";
const button="rounded-lg border border-neutral-200 px-4 py-2 text-sm hover:bg-neutral-50";
export function AlbumsView({treeId,albumId=null,personId=null,page=1,bootstrap}:{treeId:string;albumId?:string|null;personId?:string|null;page?:number;bootstrap?:AlbumBootstrap}){
 const {locale}=useLocale(),scope=useQueryScope();
 const label=(nl:string,en:string,pl:string)=>locale==="nl"?nl:locale==="pl"?pl:en;
 const params=new URLSearchParams({page:String(page),...(albumId?{album:albumId}:{}),...(personId?{person:personId}:{})}).toString();
 const load=useCallback((signal:AbortSignal)=>readJson<Albums>(`/api/trees/${treeId}/albums?${params}`,signal),[treeId,params]);
 const initial=bootstrap?.userId===scope?.userId?bootstrap:undefined;
 const result=useSessionQuery("photos",{albums:true,albumId,personId,page},load,true,initial?.data??undefined,initial?.readAt);
 const refresh=result.refresh;
 useEffect(()=>{const update=()=>{if(document.visibilityState==="visible")void refresh();};window.addEventListener("focus",update);window.addEventListener("online",update);return()=>{window.removeEventListener("focus",update);window.removeEventListener("online",update);};},[refresh]);
 const [selected,setSelected]=useSessionViewState<string|null>(`album-lightbox:${albumId}`,null);
 const album=result.data?.items[0],photos=album?.photos??[],index=photos.findIndex(p=>p.id===selected),photo=photos[index];
 const title=label("Familiealbums","Family albums","Albumy rodzinne");
 if(personId&&!result.data&&!result.error)return null;
 if(personId&&result.data&&!result.data.items.length&&!result.error)return null;
 return <section data-albums-ready={result.data?"true":undefined} className={personId?"border-t border-neutral-100 p-4":"mx-auto w-full max-w-6xl px-4 py-8 sm:px-8"}>
  <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><div>
   {!personId&&<Link className="text-sm text-neutral-500 underline" href={albumId?`/t/${treeId}/albums`:`/t/${treeId}/photos`}>{albumId?title:label("Foto’s","Photos","Zdjęcia")}</Link>}
   <h1 className={personId?"font-semibold":"mt-3 text-3xl font-semibold"}>{albumId?album?.title||title:title}</h1>
   {albumId&&<p className="mt-2 text-sm text-neutral-500">{album?.date_label}</p>}
  </div><button type="button" className={button} disabled={result.refreshing} onClick={()=>void refresh()}>{label("Vernieuwen","Refresh","Odśwież")}</button></div>
  {!!result.error&&<p role="alert" className="mb-4">{label("Kon albums niet vernieuwen. Probeer opnieuw.","Could not refresh albums. Please retry.","Nie udało się odświeżyć albumów. Spróbuj ponownie.")}</p>}
  {!result.data&&!result.error&&<p role="status">{label("Albums laden…","Loading albums…","Ładowanie albumów…")}</p>}
  {albumId&&album?<>
   <p className="mb-6 max-w-3xl whitespace-pre-line leading-relaxed text-neutral-700">{album.description}</p>
   {album.source_url&&<a href={album.source_url} className="mb-6 inline-block text-sm underline">{label("Bericht van Tjeerd · bron","Tjeerd’s message · source","Wiadomość Tjeerda · źródło")}</a>}
   <div className="grid grid-cols-2 gap-4 md:grid-cols-3">{photos.map((p,i)=><figure key={p.id} className="overflow-hidden rounded-xl border border-neutral-200"><button type="button" className="block w-full focus-visible:outline-2" onClick={()=>setSelected(p.id)} aria-label={p.caption}><img src={`/api/album-photos/${p.id}`} alt={p.caption} loading={i<3?"eager":"lazy"} width={800} height={600} className="aspect-[4/3] w-full bg-neutral-100 object-contain"/></button><figcaption className="p-3"><p className="text-sm">{p.caption}</p><div className="mt-3 flex flex-wrap gap-2">{p.people.map(person=><Link className="rounded-full bg-neutral-100 px-2 py-1 text-xs hover:underline" key={person.id} href={`/t/${treeId}/persons/${person.id}`}>{person.name}</Link>)}</div></figcaption></figure>)}</div>
  </>:<><div className={personId?"grid gap-3":"grid gap-5 sm:grid-cols-2 lg:grid-cols-3"}>{result.data?.items.map(a=><Link key={a.id} href={`/t/${treeId}/albums/${a.id}`} className="overflow-hidden rounded-xl border border-neutral-200 hover:border-neutral-400">{a.cover_id&&<img src={`/api/album-photos/${a.cover_id}`} alt="" width={800} height={600} loading="lazy" className={personId?"h-32 w-full bg-neutral-100 object-contain":"aspect-[4/3] w-full bg-neutral-100 object-contain"}/>}<div className="p-4"><h2 className="font-medium">{a.title}</h2><p className="mt-1 text-sm text-neutral-500">{a.date_label} · {a.photo_count} {label("foto’s","photos","zdjęć")}</p></div></Link>)}</div>
  {result.data&&!result.data.items.length&&<p>{label("Nog geen albums.","No albums yet.","Nie ma jeszcze albumów.")}</p>}
  {!personId&&<div className="mt-6 flex gap-4">{page>1&&<Link className={button} href={`?page=${page-1}`}>{label("Vorige","Previous","Poprzednia")}</Link>}{result.data?.items.length===24&&<Link className={button} href={`?page=${page+1}`}>{label("Volgende","Next","Następna")}</Link>}</div>}</>}
  {photo&&<Dialog open onClose={()=>setSelected(null)} labelledBy="album-photo-title" size="5xl" mobile="fullscreen"><div className="overflow-y-auto p-4"><h2 id="album-photo-title" className="sr-only">{album?.title||title}</h2><div className="mb-3 flex items-center justify-between gap-2"><button className={button} disabled={index<=0} onClick={()=>setSelected(photos[index-1].id)}>{label("Vorige","Previous","Poprzednie")}</button><span>{index+1} / {photos.length}</span><button className={button} disabled={index>=photos.length-1} onClick={()=>setSelected(photos[index+1].id)}>{label("Volgende","Next","Następne")}</button><button className={button} onClick={()=>setSelected(null)}>{label("Sluiten","Close","Zamknij")}</button></div><img src={`/api/album-photos/${photo.id}`} alt={photo.caption} className="mx-auto max-h-[65dvh] object-contain"/><p className="my-3">{photo.caption}</p><a className="text-sm underline" href={`/api/record-scans/${photo.original_path}`} target="_blank" rel="noreferrer">{label("Originele foto openen","Open original photo","Otwórz oryginalne zdjęcie")}</a></div></Dialog>}
 </section>;
}
