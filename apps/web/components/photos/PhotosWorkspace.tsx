"use client";
import Link from "next/link";
import Form from "next/form";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/context";
import { useSessionViewState, useQueryScope, sessionViewSlot } from "@/lib/query/provider";
import { Dialog } from "@/components/ui/Dialog";
import { PhotoNavigation } from "./PhotoNavigation";
import type { GalleryItem } from "@/lib/photos/types";
export type { GalleryItem } from "@/lib/photos/types";
const ModelStage = dynamic(() => import("@/components/reunion/ModelStage").then(m => m.ModelStage), { ssr: false });
const button = "rounded-full border border-neutral-200 bg-white px-4 py-2 text-sm hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-neutral-500 disabled:opacity-40";

export function PhotosWorkspace({ treeId, portraits, items, page, total, query, failed, onRetry, refreshing = false }: {
  treeId: string; portraits: boolean; items: GalleryItem[]; page: number; total: number; query: string; failed: boolean; onRetry?: () => void; refreshing?: boolean;
}) {
  const router = useRouter(), t = useT(), { locale } = useLocale();
  const en = locale === "en";
  const label = (nl: string, en: string, pl: string) => locale === "nl" ? nl : locale === "pl" ? pl : en;
  const scope = useQueryScope();
  const clearSearch = () => sessionViewSlot<string>(scope, `photos:${portraits}:1::search`).write("");
  const key = `photos:${portraits}:${page}:${query}`;
  const [selected, setSelected] = useSessionViewState<string | null>(`${key}:selected`, null);
  const [draft, setDraft] = useSessionViewState(`${key}:search`, query);
  const index = items.findIndex(p => p.id === selected), item = items[index];
  const href = (next: number) => `/t/${treeId}/photos?${new URLSearchParams({ view: portraits ? "portraits" : "photos", page: String(next), q: query })}`;
  const title = portraits ? t("photosPortraits") : t("navPhotos");
  return <main data-perf-ready={!failed ? "true" : undefined} className="mx-auto w-full max-w-7xl px-5 py-7 sm:px-8 sm:py-10">
    <header className="mb-7 flex items-start justify-between gap-4">
      <div><h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1><p className="mt-2 max-w-xl text-sm leading-relaxed text-neutral-500">{label("Familieherinneringen, bij elkaar op één plek.", "Family memories, together in one place.", "Rodzinne wspomnienia w jednym miejscu.")}</p></div>
      {onRetry && <button type="button" className={button} disabled={refreshing} onClick={onRetry}>{refreshing ? label("Vernieuwen…", "Refreshing…", "Odświeżanie…") : label("Vernieuwen", "Refresh", "Odśwież")}</button>}
    </header>
    <PhotoNavigation treeId={treeId} active={portraits ? "portraits" : "photos"} />
    <Form prefetch={false} className="mb-6 flex flex-wrap items-center gap-2" action={`/t/${treeId}/photos`}>
      <input type="hidden" name="view" value={portraits ? "portraits" : "photos"} />
      <input name="q" value={draft} onChange={e => setDraft(e.target.value)} maxLength={100} aria-label={label("Zoek op persoon", "Search by person", "Szukaj osoby")}
        placeholder={label("Zoek op persoon…", "Search by person…", "Szukaj osoby…")} className="min-w-0 flex-1 rounded-full border border-neutral-200 bg-neutral-50 px-4 py-2.5 text-sm outline-offset-2 sm:max-w-xs" />
      <button className={button}>{label("Zoeken", "Search", "Szukaj")}</button>
      {query && <Link onClick={clearSearch} href={`/t/${treeId}/photos?view=${portraits ? "portraits" : "photos"}`} className={button}>{label("Wissen", "Clear", "Wyczyść")}</Link>}
      {!failed && <span className="ml-auto text-xs text-neutral-500">{total} {label(portraits ? "portretten" : "foto’s", portraits ? "portraits" : "photos", portraits ? "portretów" : "zdjęć")}</span>}
    </Form>
    {failed ? <div role="alert" className="rounded-2xl border p-8"><p>{label("De galerij kon niet worden geladen. Probeer het opnieuw.", "The gallery could not be loaded. Please try again.", "Nie udało się wczytać galerii. Spróbuj ponownie.")}</p><button type="button" className={`${button} mt-4`} onClick={() => onRetry ? onRetry() : router.refresh()}>{label("Opnieuw", "Retry", "Ponów")}</button></div>
      : !items.length ? <div className="rounded-2xl border border-dashed border-neutral-300 p-12 text-center text-neutral-500">{query ? label("Geen resultaten voor deze persoon.", "No matches for this person.", "Brak zdjęć tej osoby.") : label("Nog geen foto’s.", "No photos yet.", "Nie ma jeszcze zdjęć.")}</div>
      : <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4">
        {items.map((photo, i) => <figure key={photo.id} className="min-w-0">
          <button onClick={() => setSelected(photo.id)} className="group block w-full overflow-hidden rounded-2xl bg-neutral-100 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-500" aria-label={photo.caption || photo.name}>
            <div className="flex aspect-[4/3] items-center justify-center">{photo.preview ? <img src={portraits ? photo.preview : `${photo.preview}?thumbnail=1`} width={512} height={384} decoding="async" alt={photo.caption || photo.name} loading={i < 2 ? "eager" : "lazy"} className="h-full w-full object-contain" /> : <span className="text-3xl text-neutral-400">3D</span>}</div>
          </button>
          <figcaption className="pt-3">
            <p className="line-clamp-2 text-sm leading-relaxed text-neutral-800">{photo.caption || photo.name}</p>
            {photo.album ? <Link prefetch={false} href={`/t/${treeId}/albums/${photo.album.id}`} className="mt-1.5 block truncate text-xs font-medium text-neutral-500 hover:text-neutral-900 hover:underline">{photo.album.title} ↗</Link> : <p className="mt-1.5 truncate text-xs text-neutral-500">{photo.caption ? photo.name : photo.date}</p>}
          </figcaption>
        </figure>)}
      </div>}
    {!failed && (page > 1 || page * 48 < total) && <div className="mt-10 flex items-center justify-center gap-4">{page > 1 && <Link prefetch={false} className={button} href={href(page - 1)}>{label("Vorige", "Previous", "Poprzednia")}</Link>}<span className="text-sm text-neutral-500">{page} / {Math.max(page, Math.ceil(total / 48))}</span>{page * 48 < total && <Link prefetch={false} className={button} href={href(page + 1)}>{label("Volgende", "Next", "Następna")}</Link>}</div>}
    <Dialog open={!!item} onClose={() => setSelected(null)} size="5xl" mobile="fullscreen" labelledBy="gallery-title">
      {item && <><header className="flex items-center justify-between gap-3 border-b px-5 py-4"><h2 id="gallery-title" className="truncate font-medium">{item.name}</h2><button className={button} onClick={() => setSelected(null)}>{label("Sluiten", "Close", "Zamknij")}</button></header>
        <div className="relative min-h-0 flex-1 bg-neutral-950">{portraits ? <Portrait key={item.id} item={item} en={en} /> : <img src={item.src} alt={item.caption || item.name} className="h-full max-h-[60dvh] min-h-48 w-full object-contain" />}</div>
        <div className="max-h-[28dvh] overflow-y-auto px-5 py-4"><p className="text-sm leading-relaxed">{item.caption}</p>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">{item.people?.map(p => <Link prefetch={false} key={p.id} className="text-xs text-neutral-500 underline decoration-neutral-300 underline-offset-4" href={`/t/${treeId}/persons/${p.id}`}>{p.name}</Link>)}</div>
          {item.album && <Link prefetch={false} href={`/t/${treeId}/albums/${item.album.id}`} className="mt-3 inline-block text-sm font-medium underline underline-offset-4">{label("Bekijk album", "View album", "Zobacz album")} · {item.album.title}</Link>}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3">
          <button className={button} disabled={index <= 0} onClick={() => setSelected(items[index - 1].id)}>{label("Vorige", "Previous", "Poprzednie")}</button>
          {!item.album && item.personId && <Link prefetch={false} href={`/t/${treeId}/tree-v6/${item.personId}`} className="text-sm underline">{label("Bekijk persoon", "View person", "Zobacz osobę")}</Link>}
          <span className="text-xs tabular-nums text-neutral-500">{(page - 1) * 48 + index + 1} / {total}</span>
          <button className={button} disabled={index >= items.length - 1} onClick={() => setSelected(items[index + 1].id)}>{label("Volgende", "Next", "Następne")}</button>
        </footer></>}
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
