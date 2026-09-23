"use client";
import Link from "next/link";
import { useCallback, useEffect } from "react";
import { useQueryScope, useSessionQuery, useSessionViewState } from "@/lib/query/provider";
import { readJson } from "@/lib/query/store";
import { useLocale } from "@/lib/i18n/context";
import { Dialog } from "@/components/ui/Dialog";
import { PhotoNavigation } from "@/components/photos/PhotoNavigation";
import type { Albums, AlbumBootstrap } from "@/lib/albums/types";
const button = "rounded-full border border-neutral-200 bg-white px-4 py-2 text-sm hover:bg-neutral-50 focus-visible:outline-2 disabled:opacity-40";
export function AlbumsView({ treeId, albumId = null, personId = null, page = 1, bootstrap }: {
  treeId: string; albumId?: string | null; personId?: string | null; page?: number; bootstrap?: AlbumBootstrap;
}) {
  const { locale } = useLocale(), scope = useQueryScope();
  const label = (nl: string, en: string, pl: string) => locale === "nl" ? nl : locale === "pl" ? pl : en;
  const params = new URLSearchParams({ page: String(page), ...(albumId ? { album: albumId } : {}), ...(personId ? { person: personId } : {}) }).toString();
  const load = useCallback((signal: AbortSignal) => readJson<Albums>(`/api/trees/${treeId}/albums?${params}`, signal), [treeId, params]);
  const initial = bootstrap?.userId === scope?.userId ? bootstrap : undefined;
  const result = useSessionQuery("photos", { albums: true, albumId, personId, page }, load, true, initial?.data ?? undefined, initial?.readAt);
  const refresh = result.refresh;
  useEffect(() => {
    const update = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", update); window.addEventListener("online", update);
    return () => { window.removeEventListener("focus", update); window.removeEventListener("online", update); };
  }, [refresh]);
  const [selected, setSelected] = useSessionViewState<string | null>(`album-lightbox:${albumId}`, null);
  const [about, setAbout] = useSessionViewState(`album-about:${albumId}`, false);
  const album = result.data?.items[0], photos = album?.photos ?? [], index = photos.findIndex(p => p.id === selected), photo = photos[index];
  const title = label("Albums", "Albums", "Albumy");
  if (personId && !result.error && (!result.data || !result.data.items.length)) return null;
  return <section data-albums-ready={result.data ? "true" : undefined} data-perf-refreshing={result.refreshing}
    className={personId ? "border-t border-neutral-100 p-4" : "mx-auto w-full max-w-6xl px-5 py-7 sm:px-8 sm:py-10"}>
    {albumId && <Link prefetch={false} className="mb-5 inline-flex text-sm text-neutral-500 hover:text-neutral-900" href={`/t/${treeId}/albums`}>← {label("Alle albums", "All albums", "Wszystkie albumy")}</Link>}
    <header className={`flex items-start justify-between gap-4 ${personId ? "mb-4" : "mb-7"}`}>
      <div className="min-w-0">
        {personId ? <h2 className="text-sm font-semibold">{label("Familiealbums", "Family albums", "Albumy rodzinne")}</h2> : <h1 className="max-w-3xl text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{albumId ? album?.title || title : title}</h1>}
        {albumId && album && <p className="mt-3 text-sm leading-relaxed text-neutral-500">{album.date_label}<span className="mx-2" aria-hidden>·</span>{album.photo_count} {label("foto’s", "photos", "zdjęć")}</p>}
        {!personId && !albumId && <p className="mt-2 text-sm text-neutral-500">{label("De gelegenheden en verhalen achter de foto’s.", "The occasions and stories behind the photographs.", "Wydarzenia i historie na rodzinnych zdjęciach.")}</p>}
      </div>
      <button type="button" className={`${button} shrink-0`} disabled={result.refreshing} onClick={() => void refresh()}>{result.refreshing ? label("Vernieuwen…", "Refreshing…", "Odświeżanie…") : label("Vernieuwen", "Refresh", "Odśwież")}</button>
    </header>
    {!personId && !albumId && <PhotoNavigation treeId={treeId} active="albums" />}
    {!!result.error && <p role="alert" className="mb-5 rounded-xl bg-amber-50 p-4 text-sm">{label("Kon albums niet vernieuwen. Probeer opnieuw.", "Could not refresh albums. Please retry.", "Nie udało się odświeżyć albumów. Spróbuj ponownie.")}</p>}
    {!result.data && !result.error && <p role="status">{label("Albums laden…", "Loading albums…", "Ładowanie albumów…")}</p>}
    {albumId && album ? <>
      {(album.description || album.source_url) && <div className="mb-7 rounded-2xl bg-neutral-50 px-5 py-3">
        <button type="button" aria-expanded={about} aria-controls="album-context" onClick={() => setAbout(!about)} className="flex w-full items-center justify-between py-1 text-left text-sm font-medium">
          {label("Over dit album", "About this album", "O tym albumie")}<span aria-hidden>{about ? "−" : "+"}</span>
        </button>
        {about && <div id="album-context" className="pb-2 pt-4"><p className="max-w-3xl whitespace-pre-line text-sm leading-7 text-neutral-600">{album.description}</p>
          {album.source_url && <a href={album.source_url} target="_blank" rel="noreferrer" className="mt-4 inline-block text-sm font-medium underline decoration-neutral-300 underline-offset-4">{label("Bekijk de bron", "View source", "Zobacz źródło")} ↗</a>}
        </div>}
      </div>}
      <div className="grid gap-x-7 gap-y-8 sm:grid-cols-2">
        {photos.map((p, i) => <figure key={p.id} className="min-w-0">
          <button type="button" className="block w-full overflow-hidden rounded-2xl bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-4" onClick={() => setSelected(p.id)} aria-label={p.caption}>
            <img src={`/api/album-photos/${p.id}?thumbnail=1`} alt={p.caption} loading={i < 2 ? "eager" : "lazy"} decoding="async" width={512} height={384} className="aspect-[4/3] w-full object-contain" />
          </button>
          <figcaption className="flex gap-3 pt-3"><span className="pt-0.5 text-xs tabular-nums text-neutral-400">{String(i + 1).padStart(2, "0")}</span><p className="text-sm leading-relaxed text-neutral-700">{p.caption}</p></figcaption>
        </figure>)}
      </div>
    </> : <>
      <div className={personId ? "grid gap-3" : "grid gap-7 sm:grid-cols-2 lg:grid-cols-3"}>
        {result.data?.items.map((a, i) => <Link prefetch={false} key={a.id} href={`/t/${treeId}/albums/${a.id}`} className={personId ? "group flex items-center gap-4 rounded-xl bg-neutral-50 p-3 hover:bg-neutral-100" : "group min-w-0"}>
          <div className={personId ? "h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-neutral-100" : "relative overflow-hidden rounded-2xl bg-neutral-100"}>
            {a.cover_id && <img src={`/api/album-photos/${a.cover_id}?thumbnail=1`} alt="" width={512} height={384} loading={i === 0 ? "eager" : "lazy"} decoding="async" className={personId ? "h-full w-full object-contain" : "aspect-[4/3] w-full object-contain"} />}
            {!personId && <span className="absolute bottom-3 right-3 rounded-full bg-white/95 px-3 py-1 text-xs tabular-nums shadow-sm">{a.photo_count} {label("foto’s", "photos", "zdjęć")}</span>}
          </div>
          <div className={personId ? "min-w-0" : "pt-4"}><h3 className="font-medium leading-snug group-hover:underline">{a.title}</h3><p className="mt-1.5 text-xs leading-relaxed text-neutral-500">{a.date_label}</p></div>
        </Link>)}
      </div>
      {result.data && !result.data.items.length && <p className="py-10 text-center text-neutral-500">{label("Nog geen albums.", "No albums yet.", "Nie ma jeszcze albumów.")}</p>}
      {!personId && <div className="mt-8 flex gap-4">{page > 1 && <Link prefetch={false} className={button} href={`?page=${page - 1}`}>{label("Vorige", "Previous", "Poprzednia")}</Link>}{result.data?.items.length === 24 && <Link prefetch={false} className={button} href={`?page=${page + 1}`}>{label("Volgende", "Next", "Następna")}</Link>}</div>}
    </>}
    {photo && <Dialog open onClose={() => setSelected(null)} labelledBy="album-photo-title" size="5xl" mobile="fullscreen">
      <header className="flex items-center justify-between gap-4 px-5 py-4"><h2 id="album-photo-title" className="truncate text-sm font-medium">{album?.title || title}</h2><button className={button} onClick={() => setSelected(null)}>{label("Sluiten", "Close", "Zamknij")}</button></header>
      <div className="min-h-0 flex-1 bg-neutral-950"><img src={`/api/album-photos/${photo.id}`} alt={photo.caption} className="h-full max-h-[60dvh] min-h-48 w-full object-contain" /></div>
      <div className="max-h-[28dvh] overflow-y-auto px-5 py-4"><p className="text-sm leading-relaxed">{photo.caption}</p><div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">{photo.people.map(person => <Link prefetch={false} className="text-xs text-neutral-500 underline decoration-neutral-300 underline-offset-4" key={person.id} href={`/t/${treeId}/persons/${person.id}`}>{person.name}</Link>)}</div></div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3"><button className={button} disabled={index <= 0} onClick={() => setSelected(photos[index - 1].id)}>{label("Vorige", "Previous", "Poprzednie")}</button><span className="text-xs tabular-nums text-neutral-500">{index + 1} / {photos.length}</span><a className="text-xs underline underline-offset-4" href={`/api/record-scans/${photo.original_path}`} target="_blank" rel="noreferrer">{label("Originele foto openen", "Open original photo", "Otwórz oryginalne zdjęcie")}</a><button className={button} disabled={index >= photos.length - 1} onClick={() => setSelected(photos[index + 1].id)}>{label("Volgende", "Next", "Następne")}</button></footer>
    </Dialog>}
  </section>;
}
