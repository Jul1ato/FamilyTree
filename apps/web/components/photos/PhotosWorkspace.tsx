"use client";
import { polishUi } from "@/lib/i18n/inline";

import Link from "next/link";
import Form from "next/form";
import {useRouter} from "next/navigation";
import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/context";
import { Dialog } from "@/components/ui/Dialog";
const ModelStage = dynamic(() => import("@/components/reunion/ModelStage").then((m) => m.ModelStage), { ssr: false });
export interface GalleryItem { id: string; personId: string; name: string; src: string; preview: string | null; caption: string; date: string }
const button = "rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-neutral-500 disabled:opacity-40";

export function PhotosWorkspace({ treeId, portraits, items, page, total, query, failed, onRetry }: {
  treeId: string; portraits: boolean; items: GalleryItem[]; page: number; total: number; query: string; failed: boolean; onRetry?:()=>void;
}) {
  const router=useRouter();
  const t = useT();
  const { locale } = useLocale();
  const en = locale === "en";
  const [selected, setSelected] = useState<number | null>(null);
  const item = selected === null ? null : items[selected];
  const href = (next: number, mode = portraits) => `/t/${treeId}/photos?${new URLSearchParams({ view: mode ? "portraits" : "photos", page: String(next), q: query })}`;
  return <main data-perf-ready={!failed?"true":undefined} className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-8">
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div><p className="mb-2 text-xs font-medium uppercase tracking-widest text-neutral-400">{t("navPhotos")}</p><h1 className="text-3xl font-semibold tracking-tight">{t(portraits ? "photosPortraits" : "photosMine")}</h1><p className="mt-2 text-sm text-neutral-500">{locale === "pl" ? polishUi("Browse the memories in your family tree.") : (en ? "Browse the memories in your family tree." : "Blader door de herinneringen in je stamboom.")}</p></div>
      <select aria-label={t("navPhotos")} value={portraits ? "portraits" : "photos"} onChange={(event) => { router.push(href(1, event.target.value === "portraits")); }} className={button}><option value="photos">{t("photosMine")}</option><option value="portraits">{t("photosPortraits")}</option></select>
    </div>
    <Link href={`/t/${treeId}/albums`} className="mb-6 inline-flex rounded-lg border px-4 py-2 text-sm">{locale === "nl" ? "Familiealbums" : locale === "pl" ? "Albumy rodzinne" : "Family albums"}</Link>
    <Form prefetch={false} className="mb-6 flex flex-wrap items-center gap-3" action={`/t/${treeId}/photos`}>
      <input type="hidden" name="view" value={portraits ? "portraits" : "photos"} />
      <input name="q" defaultValue={query} maxLength={100} aria-label={locale === "pl" ? polishUi("Search by person") : (en ? "Search by person" : "Zoek op persoon")} placeholder={locale === "pl" ? polishUi("Search by person…") : (en ? "Search by person…" : "Zoek op persoon…")} className="min-w-0 rounded-lg border border-neutral-200 px-4 py-2 text-sm" />
      <button className={button}>{locale === "pl" ? polishUi("Search") : (en ? "Search" : "Zoeken")}</button>
      {query && <Link href={`/t/${treeId}/photos?view=${portraits ? "portraits" : "photos"}`} className={button}>{locale === "pl" ? polishUi("Clear") : (en ? "Clear" : "Wissen")}</Link>}
      {!failed && <span className="ml-auto text-sm text-neutral-500">{total} {t(portraits ? "photosPortraits" : "navPhotos").toLowerCase()}</span>}
    </Form>
    {failed ? <div role="alert" className="rounded-xl border p-8"><p>{locale === "pl" ? polishUi("The gallery could not be loaded. Please try again.") : (en ? "The gallery could not be loaded. Please try again." : "De galerij kon niet worden geladen. Probeer het opnieuw.")}</p><button type="button" className={button} onClick={()=>onRetry?onRetry():router.refresh()}>{locale === "pl" ? polishUi("Retry") : (en ? "Retry" : "Opnieuw")}</button></div>
      : !items.length ? <div className="rounded-2xl border border-dashed border-neutral-300 p-12 text-center text-neutral-500">{query ? (locale === "pl" ? polishUi("No matches for this person.") : (en ? "No matches for this person." : "Geen resultaten voor deze persoon.")) : portraits ? (locale === "pl" ? polishUi("No 3D portraits yet. Create one from a person’s profile.") : (en ? "No 3D portraits yet. Create one from a person’s profile." : "Nog geen 3D-portretten. Maak er een via het profiel van een persoon.")) : (locale === "pl" ? polishUi("No photos yet. Upload photos from a person’s profile to see them here.") : (en ? "No photos yet. Upload photos from a person’s profile to see them here." : "Nog geen foto’s. Upload foto’s via het profiel van een persoon om ze hier te zien."))}</div>
      : <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((photo, index) => <button key={photo.id} onClick={() => setSelected(index)} className="overflow-hidden rounded-xl border border-neutral-200 bg-white text-left focus-visible:outline-2 focus-visible:outline-neutral-500">
          <div className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-neutral-100">{photo.preview ? <img src={portraits?photo.preview:`${photo.preview}?thumbnail=1`} width={512} height={384} decoding="async" alt={photo.caption || photo.name} loading="lazy" className="h-full w-full object-contain" /> : <span className="text-3xl text-neutral-400">3D</span>}</div>
          <div className="p-3"><p className="truncate text-sm font-medium">{photo.name}</p><p className="mt-1 truncate text-xs text-neutral-500">{[photo.caption, photo.date].filter(Boolean).join(" · ") || (portraits ? t("photosPortraits") : " ")}</p></div>
        </button>)}
      </div>}
    {!failed && (page > 1 || page * 48 < total) && <div className="mt-8 flex items-center justify-center gap-4">{page > 1 && <Link className={button} href={href(page - 1)}>{locale === "pl" ? polishUi("Previous") : (en ? "Previous" : "Vorige")}</Link>}<span className="text-sm text-neutral-500">{page} / {Math.max(page, Math.ceil(total / 48))}</span>{page * 48 < total && <Link className={button} href={href(page + 1)}>{locale === "pl" ? polishUi("Next") : (en ? "Next" : "Volgende")}</Link>}</div>}
    <Dialog open={!!item} onClose={() => setSelected(null)} size="5xl" mobile="fullscreen" labelledBy="gallery-title">
      {item && <><div className="flex items-center justify-between gap-3 border-b p-4"><div><h2 id="gallery-title" className="font-semibold">{item.name}</h2><p className="text-sm text-neutral-500">{[item.caption, item.date].filter(Boolean).join(" · ")}</p></div><button className={button} onClick={() => setSelected(null)}>{locale === "pl" ? polishUi("Close") : (en ? "Close" : "Sluiten")}</button></div>
        <div className="relative min-h-0 flex-1 bg-neutral-950">{portraits ? <Portrait key={item.id} item={item} en={en} /> : <img src={item.src} alt={item.caption || item.name} className="h-full w-full object-contain" />}</div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4">
          {selected === 0 && page > 1 ? <Link className={button} href={href(page - 1)}>{locale === "pl" ? polishUi("Previous page") : (en ? "Previous page" : "Vorige pagina")}</Link> : <button className={button} disabled={selected === 0} onClick={() => setSelected((n) => Math.max(0, (n ?? 0) - 1))}>{locale === "pl" ? polishUi("Previous") : (en ? "Previous" : "Vorige")}</button>}
          <Link href={`/t/${treeId}/tree-v6/${item.personId}`} className="text-sm underline">{locale === "pl" ? polishUi("View person") : (en ? "View person" : "Bekijk persoon")}</Link><span className="text-xs text-neutral-500">{(page - 1) * 48 + (selected ?? 0) + 1} / {total}</span>
          {selected === items.length - 1 && page * 48 < total ? <Link className={button} href={href(page + 1)}>{locale === "pl" ? polishUi("Next page") : (en ? "Next page" : "Volgende pagina")}</Link> : <button className={button} disabled={selected === items.length - 1} onClick={() => setSelected((n) => Math.min(items.length - 1, (n ?? 0) + 1))}>{locale === "pl" ? polishUi("Next") : (en ? "Next" : "Volgende")}</button>}
        </div></>}
    </Dialog>
  </main>;
}
function Portrait({ item, en }: { item: GalleryItem; en: boolean }) {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const onFail = useCallback(() => setFailed(true), []);
  const onReady = useCallback(() => setReady(true), []);
  return <div className="relative h-full w-full overflow-hidden">
    {item.preview && <img src={item.preview} alt={item.name} className="absolute inset-0 h-full w-full object-contain" />}
    {!failed && <ModelStage src={item.src} speaking={false} onFail={onFail} onReady={onReady} />}
    {(!ready || failed) && <p role="status" className="absolute inset-x-4 bottom-4 rounded-lg bg-black/70 p-3 text-center text-sm text-white">{failed ? (en ? "3D could not be loaded." : "3D kon niet worden geladen.") : (en ? "Loading 3D portrait…" : "3D-portret laden…")}</p>}
  </div>;
}
