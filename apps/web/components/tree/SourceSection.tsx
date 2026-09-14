"use client";
import { useEffect, useState } from "react";
import { useLocale } from "@/lib/i18n/context";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { attachPersonSource, prepareSourceUpload, savePersonResearch } from "@/app/t/[treeId]/records/source-actions";
import { SOURCE_MAX_BYTES, sourceCitationUrl, type SourceAttachmentInput } from "@/lib/records/source-input";
import { LinkedNotes } from "./LinkedNotes";

const copy = {
  nl: { title: "Onderzoek en bronnen", researchTitle: "Onderzoeksnotities", editResearch: "Onderzoek bewerken", researchReason: "Wat is er veranderd en waarom?", saveResearch: "Onderzoek en toelichting opslaan", researchIntro: "Bewijs, tegenstrijdige gegevens en open vragen. Het familieverhaal staat afzonderlijk hierboven.", add: "Bron toevoegen", intro: "Bewaar het origineel, wijs aan waar de informatie staat en leg uit wat het ondersteunt. De bronverwijzing en toelichting verschijnen samen in Onderzoek en bronnen en Geschiedenis.", name: "Titel van de bron", citation: "Auteur, datum en archief of herkomst", locator: "Pagina, aktenummer of vindplaats", assessment: "Soort bewijs", original: "Origineel document", research: "Onderzoek of transcriptie", family: "Familiegetuigenis", uncertain: "Onzeker / nader te onderzoeken", explanation: "Wat ondersteunt deze bron? Wat blijft onzeker?", file: "Origineel document (PDF of afbeelding, maximaal 10 MB)", url: "Of een blijvende bronlink", save: "Bron en toelichting opslaan", saving: "Bron wordt bewaard…", cancel: "Annuleren", full: "Volledige bronvermelding", unavailable: "Deze bron heeft nog geen document of link.", failed: "Bronnen konden niet worden geladen.", access: "Documenten hier zijn toegankelijk voor leden van deze stamboom. Gebruik Medische gegevens voor afgeschermde medische documenten.", done: "Onderzoek en toelichting opgeslagen.", history: "Bekijk toelichting", tooLarge: "Het document is groter dan 10 MB.", empty: "Nog geen bronnen gekoppeld." },
  en: { title: "Research & sources", researchTitle: "Research notes", editResearch: "Edit research", researchReason: "What changed and why?", saveResearch: "Save research and explanation", researchIntro: "Evidence, conflicting details and open questions. The family story is kept separately above.", add: "Add source", intro: "Preserve the original, identify the relevant passage, and explain what it supports. The citation and explanation are saved together in Research & sources and History.", name: "Source title", citation: "Author, date and archive or provenance", locator: "Page, record number or location", assessment: "Evidence type", original: "Original document", research: "Research or transcription", family: "Family testimony", uncertain: "Uncertain / needs research", explanation: "What does this source support? What remains uncertain?", file: "Original document (PDF or image, up to 10 MB)", url: "Or a permanent source link", save: "Save source and explanation", saving: "Preserving source…", cancel: "Cancel", full: "Full citation", unavailable: "This source has no document or link yet.", failed: "Could not load sources.", access: "Documents here are available to tree members. Use Medical information for restricted medical documents.", done: "Research and explanation saved.", history: "View explanation", tooLarge: "The document exceeds 10 MB.", empty: "No sources linked yet." },
  pl: { title: "Badania i źródła", researchTitle: "Notatki badawcze", editResearch: "Edytuj badania", researchReason: "Co się zmieniło i dlaczego?", saveResearch: "Zapisz badania i wyjaśnienie", researchIntro: "Dowody, sprzeczne dane i otwarte pytania. Historia rodzinna znajduje się osobno powyżej.", add: "Dodaj źródło", intro: "Zachowaj oryginał, wskaż odpowiedni fragment i wyjaśnij, co potwierdza. Odnośnik i wyjaśnienie zostaną zapisane razem w sekcji Badania i źródła oraz w historii.", name: "Tytuł źródła", citation: "Autor, data oraz archiwum lub pochodzenie", locator: "Strona, numer aktu lub miejsce", assessment: "Rodzaj dowodu", original: "Oryginalny dokument", research: "Opracowanie lub transkrypcja", family: "Relacja rodzinna", uncertain: "Niepewne / wymaga badań", explanation: "Co potwierdza źródło? Co pozostaje niepewne?", file: "Oryginał (PDF lub obraz, do 10 MB)", url: "Lub trwały odnośnik do źródła", save: "Zapisz źródło i wyjaśnienie", saving: "Zapisywanie źródła…", cancel: "Anuluj", full: "Pełny opis źródła", unavailable: "To źródło nie ma jeszcze dokumentu ani odnośnika.", failed: "Nie udało się wczytać źródeł.", access: "Dokumenty są dostępne dla członków drzewa. Dokumenty medyczne z ograniczonym dostępem dodaj w sekcji medycznej.", done: "Zapisano badania i wyjaśnienie.", history: "Zobacz wyjaśnienie", tooLarge: "Dokument przekracza 10 MB.", empty: "Nie przypisano jeszcze źródeł." },
};
type Citation = { note: string; source: { id: string; title: string; citation: string; url: string | null } };
const inputClass = "mt-1 w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm";
const buttonClass = "rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-50";
export function SourceSection({ treeId, personId, editing, personVersion, onSaved }: {
  treeId: string; personId: string; editing: boolean; personVersion: string;
  onSaved: (person: { notes: string; updatedAt: string } | null) => void;
}) {
  const { locale } = useLocale();
  const t = copy[locale];
  const [sources, setSources] = useState<Citation[]>([]);
  const [research, setResearch] = useState("");
  const [researchVersion, setResearchVersion] = useState("");
  const [researchEditVersion, setResearchEditVersion] = useState("");
  const [researchOpen, setResearchOpen] = useState(false);
  const [researchDraft, setResearchDraft] = useState("");
  const [researchOperation, setResearchOperation] = useState(() => crypto.randomUUID());
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [discussionId, setDiscussionId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ scanId: string; storagePath: string; uploaded: boolean } | null>(null);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/persons/${personId}/sources`, { cache: "no-store", signal: controller.signal })
      .then(async r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(body => { if (!controller.signal.aborted) { setSources(body.sources); setResearch(body.researchNotes ?? ""); setResearchVersion(body.updatedAt ?? ""); setLoaded(true); setLoadError(false); } })
      .catch(() => { if (!controller.signal.aborted) { setLoadError(true); setLoaded(true); } });
    return () => controller.abort();
  }, [personId, personVersion, revision]);

  if (!editing && !loadError && (!loaded || (sources.length === 0 && !research))) return null;
  return <section className="border-t border-neutral-100 px-4 py-4" aria-label={t.title}>
    <details open={editing || undefined}>
    <summary className="cursor-pointer text-sm font-semibold text-neutral-800">{t.title}</summary>
    <p className="mb-3 mt-2 text-sm text-neutral-600">{t.researchIntro}</p>
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {editing && !open && !researchOpen && loaded && !loadError && <button type="button" className={buttonClass} onClick={() => {
        setDraft(null); setError(""); setDiscussionId(null); setOperationId(crypto.randomUUID()); setOpen(true);
      }}>{t.add}</button>}
      {editing && !open && !researchOpen && loaded && !loadError && <button type="button" className={buttonClass} onClick={() => {
        setResearchDraft(research); setResearchEditVersion(researchVersion); setResearchOperation(crypto.randomUUID()); setError(""); setResearchOpen(true);
      }}>{t.editResearch}</button>}
    </div>
    {research && !researchOpen && <div className="mb-4 whitespace-pre-wrap break-words text-sm text-neutral-700"><LinkedNotes text={research} /></div>}
    {researchOpen && <form className="mb-4 space-y-3" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError("");
      const form = new FormData(event.currentTarget);
      try {
        const result = await savePersonResearch({treeId,personId,operationId:researchOperation,
          expectedUpdatedAt:researchEditVersion,notes:researchDraft,explanation:String(form.get("researchReason") ?? "")});
        if(!result.ok) throw new Error(result.message);
        setResearch(researchDraft); setResearchOpen(false); setDiscussionId(result.discussionId);
        setRevision(v=>v+1); onSaved(result.person);
        window.dispatchEvent(new CustomEvent("sources-changed",{detail:{treeId}}));
      } catch(e) { setError(e instanceof Error ? e.message : t.failed); setRevision(v=>v+1); }
      finally { setBusy(false); }
    }}>
      <fieldset disabled={busy} className="space-y-3">
        <label className="block text-sm">{t.researchTitle}<textarea className={inputClass} rows={10} maxLength={50000} value={researchDraft} onChange={e=>setResearchDraft(e.target.value)} /></label>
        <label className="block text-sm">{t.researchReason}<textarea name="researchReason" className={inputClass} rows={2} required maxLength={4000} /></label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex gap-2"><button className={buttonClass} type="submit" disabled={researchDraft===research}>{busy?t.saving:t.saveResearch}</button><button className={buttonClass} type="button" onClick={()=>setResearchOpen(false)}>{t.cancel}</button></div>
      </fieldset>
    </form>}
    {loadError && <p role="alert" className="text-sm text-red-700">{t.failed}</p>}
    {loaded && !sources.length && !research && !loadError && <p className="text-sm text-neutral-500">{t.empty}</p>}
    <div className="space-y-3">{sources.map(({ source, note }) => {
      const safeUrl = sourceCitationUrl(source.url,note);
      return <article key={source.id} className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm">
        {safeUrl ? <a className="font-medium text-blue-700 underline underline-offset-2" href={safeUrl} target="_blank" rel="noopener noreferrer">{source.title || t.title}</a> : <p className="font-medium">{source.title || t.title}</p>}
        {note && <p className="mt-2 whitespace-pre-wrap text-neutral-700"><LinkedNotes text={note} /></p>}
        {!safeUrl && <p className="mt-1 text-xs text-neutral-500">{t.unavailable}</p>}
        {source.citation && <details className="mt-2 text-xs text-neutral-600"><summary className="cursor-pointer">{t.full}</summary><p className="mt-2 whitespace-pre-wrap break-words"><LinkedNotes text={source.citation} /></p></details>}
      </article>;
    })}</div>
    {discussionId && <p role="status" className="mt-3 text-sm text-green-800">{t.done} <a className="underline" href={`/t/${treeId}/discussions/${discussionId}`}>{t.history}</a></p>}
    {open && <form className="mt-4 space-y-3" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError("");
      const form = new FormData(event.currentTarget);
      try {
        const file = form.get("file") as File | null;
        let upload = draft;
        if (file?.size && !upload) {
          if (file.size > SOURCE_MAX_BYTES) throw new Error(t.tooLarge);
          const bytes = await file.arrayBuffer();
          const digest = await crypto.subtle.digest("SHA-256", bytes);
          const sha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
          const prepared = await prepareSourceUpload({ treeId, personId, name: file.name, mime: file.type, size: file.size, sha256 });
          if (!prepared.ok) throw new Error(prepared.message);
          upload = { ...prepared, uploaded: false }; setDraft(upload);
        }
        if (upload && !upload.uploaded) {
          if (!file?.size) throw new Error(t.file);
          const { error: uploadError } = await createSupabaseBrowserClient().storage.from("record-scans")
            .upload(upload.storagePath, file, { contentType: file.type, upsert: false });
          if (uploadError && String((uploadError as { statusCode?: string }).statusCode) !== "409" && !/already exists/i.test(uploadError.message)) throw new Error(uploadError.message);
          upload = { ...upload, uploaded: true }; setDraft(upload);
        }
        const values = Object.fromEntries(["title", "citation", "locator", "assessment", "explanation", "url"].map(k => [k, String(form.get(k) ?? "")]));
        const result = await attachPersonSource({ ...values, treeId, personId, operationId, scanId: upload?.scanId ?? null });
        if (!result.ok) throw new Error(result.message);
        setDiscussionId(result.discussionId); setOpen(false); setRevision(v => v + 1); onSaved(result.person);
        window.dispatchEvent(new CustomEvent("sources-changed",{detail:{treeId}}));
      } catch (e) { setError(e instanceof Error ? e.message : t.failed); }
      finally { setBusy(false); }
    }}>
      <p className="text-sm text-neutral-600">{t.intro}</p>
      <fieldset disabled={busy} className="space-y-3">
        <label className="block text-sm">{t.name}<input name="title" required maxLength={300} className={inputClass} /></label>
        <label className="block text-sm">{t.citation}<textarea name="citation" required maxLength={1700} rows={2} className={inputClass} /></label>
        <label className="block text-sm">{t.locator}<input name="locator" required maxLength={500} className={inputClass} /></label>
        <label className="block text-sm">{t.assessment}<select name="assessment" defaultValue="research" className={inputClass}>{(["original","research","family","uncertain"] as SourceAttachmentInput["assessment"][]).map(v => <option key={v} value={v}>{t[v]}</option>)}</select></label>
        <label className="block text-sm">{t.explanation}<textarea name="explanation" required maxLength={1500} rows={3} className={inputClass} /></label>
        <label className="block text-sm">{t.file}<input name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="mt-1 block w-full text-sm" onChange={() => setDraft(null)} /></label>
        <label className="block text-sm">{t.url}<input name="url" type="url" maxLength={2048} placeholder="https://" className={inputClass} /></label>
        <p className="text-xs text-neutral-500">{t.access}</p>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap gap-2"><button type="submit" className={buttonClass}>{busy ? t.saving : t.save}</button><button type="button" className={buttonClass} onClick={() => setOpen(false)}>{t.cancel}</button></div>
      </fieldset>
    </form>}
    </details>
  </section>;
}
