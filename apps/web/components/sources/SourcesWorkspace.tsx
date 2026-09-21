"use client";
import { SourceQueryLink as Link, navigateSourceQuery } from "./SourceQueryLink";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useSessionViewState } from "@/lib/query/provider";
import { useLocale } from "@/lib/i18n/context";
import { LinkedNotes } from "@/components/tree/LinkedNotes";
import { SOURCE_FILTERS, sourceOpenUrl, sourcePreview, type LibrarySource, type SourceFilter, type SourceLibrary } from "@/lib/sources/library";
const copy={
  en:{title:"Sources",intro:"The documents and references behind your family stories.",all:"All sources",documents:"Documents",links:"Web links",references:"References",search:"Search sources",placeholder:"Search by title, citation or person…",submit:"Search",clear:"Clear",empty:"No sources yet",emptyBody:"Sources linked to a person will appear here, together in one library.",noMatch:"No matching sources",noMatchBody:"Try another name or search term, or choose a different filter.",failed:"The source library could not be loaded.",retry:"Try again",untitled:"Untitled source",people:"Linked relatives",unlinked:"Not linked to a person yet",open:"Open original",noDocument:"No document or link attached yet",citation:"Source citation",back:"All sources",previous:"Previous",next:"Next",source:"sources",pdf:"PDF document",image:"Image",details:"View source",addHelp:"To add a source, open a person’s profile and choose Edit → Research & sources.",noCitation:"No citation has been recorded yet."},
  nl:{title:"Bronnen",intro:"De documenten en verwijzingen achter je familieverhalen.",all:"Alle bronnen",documents:"Documenten",links:"Weblinks",references:"Verwijzingen",search:"Bronnen zoeken",placeholder:"Zoek op titel, bronvermelding of persoon…",submit:"Zoeken",clear:"Wissen",empty:"Nog geen bronnen",emptyBody:"Bronnen die aan een persoon zijn gekoppeld verschijnen hier samen in één bibliotheek.",noMatch:"Geen bronnen gevonden",noMatchBody:"Probeer een andere naam of zoekterm, of kies een ander filter.",failed:"De bronnenbibliotheek kon niet worden geladen.",retry:"Opnieuw proberen",untitled:"Bron zonder titel",people:"Gekoppelde familieleden",unlinked:"Nog niet aan een persoon gekoppeld",open:"Origineel openen",noDocument:"Nog geen document of link gekoppeld",citation:"Bronvermelding",back:"Alle bronnen",previous:"Vorige",next:"Volgende",source:"bronnen",pdf:"PDF-document",image:"Afbeelding",details:"Bron bekijken",addHelp:"Open het profiel van een persoon en kies Bewerken → Onderzoek en bronnen om een bron toe te voegen.",noCitation:"Er is nog geen bronvermelding vastgelegd."},
  pl:{title:"Źródła",intro:"Dokumenty i odniesienia związane z historiami Twojej rodziny.",all:"Wszystkie źródła",documents:"Dokumenty",links:"Odnośniki",references:"Opisy źródeł",search:"Szukaj źródeł",placeholder:"Szukaj według tytułu, opisu lub osoby…",submit:"Szukaj",clear:"Wyczyść",empty:"Brak źródeł",emptyBody:"Źródła powiązane z osobami pojawią się tutaj, w jednej bibliotece.",noMatch:"Nie znaleziono źródeł",noMatchBody:"Spróbuj innej nazwy lub wyszukiwanego hasła albo wybierz inny filtr.",failed:"Nie udało się wczytać biblioteki źródeł.",retry:"Spróbuj ponownie",untitled:"Źródło bez tytułu",people:"Powiązani krewni",unlinked:"Nie powiązano jeszcze z żadną osobą",open:"Otwórz oryginał",noDocument:"Nie dołączono jeszcze dokumentu ani odnośnika",citation:"Opis źródła",back:"Wszystkie źródła",previous:"Poprzednia",next:"Następna",source:"źródła",pdf:"Dokument PDF",image:"Obraz",details:"Zobacz źródło",addHelp:"Aby dodać źródło, otwórz profil osoby i wybierz Edytuj → Badania i źródła.",noCitation:"Nie zapisano jeszcze opisu źródła."},
};
const button="inline-flex min-h-10 items-center justify-center rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700";
const shell="mx-auto w-full max-w-7xl px-4 py-8 sm:px-8";
function DocumentIcon(){return <svg aria-hidden="true" width="44" height="52" viewBox="0 0 44 52" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M9 2h18l10 10v38H9z"/><path d="M27 2v11h10M16 24h14M16 31h14M16 38h9"/></svg>;}
function Preview({source,treeId,title,large=false}:{source:LibrarySource;treeId:string;title:string;large?:boolean}){
 const preview=sourcePreview(source,treeId);
 const [failed,setFailed]=useState<string|null>(null);
 return <div className={`flex items-center justify-center overflow-hidden bg-stone-100 text-stone-400 ${large?"min-h-64 rounded-xl p-4":"aspect-[4/3] border-b border-neutral-100"}`}>
   {/* Private images need the caller’s cookies; bypass the public image optimizer. */}
   {/* eslint-disable-next-line @next/next/no-img-element */}
   {preview && failed!==preview ? <img src={`${preview}?thumbnail=1`} alt={large?title:""} width={768} height={576} onError={()=>setFailed(preview)} loading="lazy" className={large?"max-h-[65vh] w-full object-contain":"h-full w-full object-contain"}/> : <DocumentIcon/>}
 </div>;
}
export function SourcesWorkspace({treeId,data,failed,query,kind,page}:{treeId:string;data:SourceLibrary|null;failed:boolean;query:string;kind:SourceFilter;page:number}){
 const router=useRouter();
 const [searchDraft,setSearchDraft]=useSessionViewState(`sources-search:${kind}:${query}`,query);
 const {locale}=useLocale();const t=copy[locale];const items=data?.items ?? [];const total=data?.total ?? 0;const pageSize=data?.pageSize ?? 36;
 const href=(next=1,filter=kind,q=query)=>`/t/${treeId}/sources?${new URLSearchParams({page:String(next),kind:filter,q})}`;
 return <main data-perf-ready={!failed} className={shell}>
  <header className="mb-7"><h1 className="text-3xl font-semibold tracking-tight text-neutral-950">{t.title}</h1><p className="mt-2 text-sm text-neutral-500">{t.intro}</p></header>
  <form action={`/t/${treeId}/sources`} onSubmit={event=>{event.preventDefault();const next=href(1,kind,searchDraft);if(!navigateSourceQuery(next))router.push(next);}} className="mb-5 flex flex-wrap gap-2">
   <input name="kind" type="hidden" value={kind}/>
   <input name="q" value={searchDraft} onChange={event=>setSearchDraft(event.target.value)} maxLength={100} aria-label={t.search} placeholder={t.placeholder} className="min-h-11 min-w-0 flex-1 rounded-lg border border-neutral-200 bg-white px-4 text-sm sm:max-w-xl"/>
   <button className={button}>{t.submit}</button>{query && <Link href={href(1,kind,"")} className={button}>{t.clear}</Link>}
  </form>
  <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
   <nav aria-label={t.title} className="flex flex-wrap gap-1 rounded-xl bg-neutral-100 p-1">{SOURCE_FILTERS.map(filter=><Link key={filter} href={href(1,filter)} aria-current={kind===filter?"page":undefined} className={`rounded-lg px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-emerald-700 ${kind===filter?"bg-white font-medium text-neutral-950 shadow-sm":"text-neutral-600 hover:text-neutral-950"}`}>{t[filter]}</Link>)}</nav>
   {!failed && <p className="text-sm tabular-nums text-neutral-500">{total} {t.source}</p>}
  </div>
  {failed?<div role="alert" className="rounded-xl border border-neutral-200 p-8"><p className="mb-4">{t.failed}</p><Link className={button} href={href(page)}>{t.retry}</Link></div>:
   !items.length?<div className="rounded-2xl border border-dashed border-neutral-300 p-12 text-center"><h2 className="text-lg font-medium">{query||kind!=="all"?t.noMatch:t.empty}</h2><p className="mt-2 text-sm text-neutral-500">{query||kind!=="all"?t.noMatchBody:t.emptyBody}</p></div>:
   <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{items.map(source=>{
    const title=source.title||t.untitled;
    const format=source.mime==="application/pdf"?t.pdf:source.mime?.startsWith("image/")?t.image:t[source.kind];
    return <Link key={source.id} href={`/t/${treeId}/sources/${source.id}`} className="group overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm hover:border-emerald-700/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700">
     <Preview source={source} treeId={treeId} title={title}/>
     <div className="p-4"><p className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-400">{format}</p><h2 className="line-clamp-2 text-base font-semibold text-neutral-900 group-hover:text-emerald-800">{title}</h2>
      <p className="mt-2 line-clamp-2 min-h-10 text-sm leading-5 text-neutral-500">{source.citation || t.noCitation}</p>
      <p className="mt-4 border-t border-neutral-100 pt-3 text-xs text-neutral-500">{source.peopleCount?`${t.people}: ${source.peopleCount}`:t.unlinked}</p>
      {!!source.people.length && <p className="mt-1 truncate text-xs text-neutral-600">{source.people.slice(0,3).map(p=>p.name).join(" · ")}</p>}
     </div>
    </Link>;
   })}</div>}
  {!failed && (page>1||page*pageSize<total)&&<nav aria-label={t.title} className="mt-8 flex items-center justify-center gap-4">{page>1&&<Link href={href(page-1)} className={button}>{t.previous}</Link>}<span className="text-sm tabular-nums text-neutral-500">{page} / {Math.max(page,Math.ceil(total/pageSize))}</span>{page*pageSize<total&&<Link href={href(page+1)} className={button}>{t.next}</Link>}</nav>}
  <p className="mt-8 text-sm text-neutral-500">{t.addHelp}</p>
 </main>;
}
export function SourceDetails({treeId,sourceId,data,failed}:{treeId:string;sourceId:string;data:SourceLibrary|null;failed:boolean}){
 const {locale}=useLocale();const t=copy[locale];const source=data?.items[0];
 if(failed || !source)return <main data-perf-ready={!failed} className={shell}><p role="alert" className="mb-4">{t.failed}</p><Link href={`/t/${treeId}/sources/${sourceId}`} className={button}>{t.retry}</Link></main>;
 const title=source.title||t.untitled;const url=sourceOpenUrl(source,treeId);const page=data?.peoplePage??1;const pageSize=data?.peoplePageSize??12;
 const href=(next:number)=>`/t/${treeId}/sources/${sourceId}?peoplePage=${next}`;
 return <main data-perf-ready={!failed} className={shell}>
  <Link href={`/t/${treeId}/sources`} className="text-sm text-neutral-500 underline underline-offset-4">← {t.back}</Link>
  <header className="mb-8 mt-5 flex flex-wrap items-start justify-between gap-5"><h1 className="max-w-3xl text-3xl font-semibold tracking-tight">{title}</h1>{url?<a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center justify-center rounded-lg border border-emerald-800 bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700">{t.open} ↗</a>:<p className="text-sm text-neutral-500">{t.noDocument}</p>}</header>
  <div className="grid items-start gap-8 lg:grid-cols-[1fr_1.1fr]">
   <div><Preview source={source} treeId={treeId} title={title} large/><section className="mt-6"><h2 className="mb-3 text-base font-semibold">{t.citation}</h2><div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-600"><LinkedNotes text={source.citation||t.noCitation}/></div></section></div>
   <section><h2 className="mb-4 text-lg font-semibold">{t.people} <span className="ml-1 font-normal text-neutral-400">{source.peopleCount}</span></h2>
    {!source.peopleCount?<p className="text-sm text-neutral-500">{t.unlinked}</p>:<ul className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">{source.people.map(person=><li key={person.id} className="p-4"><Link href={`/t/${treeId}/tree/${person.id}`} className="font-medium text-emerald-800 underline underline-offset-4">{person.name}</Link>{person.citation&&<div className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-600"><LinkedNotes text={person.citation}/></div>}</li>)}</ul>}
    {(page>1||page*pageSize<source.peopleCount)&&<nav aria-label={t.people} className="mt-5 flex items-center justify-center gap-3">{page>1&&<Link href={href(page-1)} className={button}>{t.previous}</Link>}<span className="text-sm text-neutral-500">{page} / {Math.max(page,Math.ceil(source.peopleCount/pageSize))}</span>{page*pageSize<source.peopleCount&&<Link href={href(page+1)} className={button}>{t.next}</Link>}</nav>}
   </section>
  </div>
 </main>;
}
