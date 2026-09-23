import Link from "next/link";
import {useQueryScope, sessionViewSlot} from "@/lib/query/provider";
import { useLocale } from "@/lib/i18n/context";
export function PhotoNavigation({ treeId, active }: { treeId: string; active: "photos" | "albums" | "portraits" }) {
  const { locale } = useLocale();
  const scope = useQueryScope();
  const labels = locale === "nl" ? ["Alle foto’s", "Albums", "3D-portretten"] : locale === "pl" ? ["Wszystkie zdjęcia", "Albumy", "Portrety 3D"] : ["All photos", "Albums", "3D portraits"];
  const modes = ["photos", "albums", "portraits"] as const;
  return <nav aria-label={locale === "nl" ? "Fotobibliotheek" : locale === "pl" ? "Biblioteka zdjęć" : "Photo library"} className="mb-8 flex gap-6 border-b border-neutral-200">
    {modes.map((mode, i) => <Link key={mode} onClick={() => { if (mode !== "albums") sessionViewSlot<string>(scope, `photos:${mode === "portraits"}:1::search`).write(""); }} prefetch={false} href={`/t/${treeId}/${mode === "albums" ? "albums" : `photos${mode === "portraits" ? "?view=portraits" : ""}`}`}
      aria-current={mode === active ? "page" : undefined}
      className={`-mb-px border-b-2 pb-3 pt-1 text-sm font-medium focus-visible:outline-2 ${mode === active ? "border-neutral-900 text-neutral-900" : "border-transparent text-neutral-500 hover:text-neutral-900"}`}>{labels[i]}</Link>)}
  </nav>;
}
