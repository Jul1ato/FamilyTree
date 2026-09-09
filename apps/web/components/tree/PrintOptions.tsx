"use client";

import { useState } from "react";
import type { Locale } from "@/lib/i18n/translations";

export function PrintOptions({ locale, values, persons, action }: {
  locale: Locale;
  values: Record<string, string>;
  persons: Array<{ id: string; name: string }>;
  action: string;
}) {
  const [chart, setChart] = useState(values.chart);
  const [paper, setPaper] = useState(values.paper);
  const en = locale === "en";
  const label = (english: string, dutch: string) => en ? english : dutch;
  const field = "mt-1.5 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900";
  function select(name: string, title: string, options: Array<[string, string]>) {
    return <label className="text-sm font-medium text-neutral-700">{title}<select name={name} defaultValue={values[name]} disabled={(name === "orientation" || name === "size") && paper === "sheet" || name === "gensUp" && !["current", "ancestors", "hourglass"].includes(chart) || name === "gensDown" && !["current", "descendants", "hourglass"].includes(chart)} onChange={e => { if (name === "chart") setChart(e.target.value); if (name === "paper") setPaper(e.target.value); }} className={`${field} disabled:bg-neutral-100 disabled:text-neutral-400`}>{options.map(([v, text]) => <option value={v} key={v}>{text}</option>)}</select></label>;
  }
  return <form action={action} method="get" className="print-hide print-aside rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
    <div className="mb-5"><h1 className="text-xl font-semibold">{label("Create a family chart", "Maak een familiekaart")}</h1><p className="mt-1 text-sm text-neutral-500">{label("Choose who to include and how your chart will look. Update the preview, then print or download your PDF.", "Kies wie erop komt en hoe de kaart eruitziet. Werk het voorbeeld bij en druk af of download de PDF.")}</p></div>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {select("chart", label("Chart", "Kaart"), [["current", label("Current tree view", "Huidige boomweergave")], ["ancestors", label("Ancestors", "Voorouders")], ["descendants", label("Descendants & partners", "Nakomelingen en partners")], ["hourglass", label("Ancestors & descendants", "Voorouders en nakomelingen")], ["close", label("Close family", "Naaste familie")], ["everyone", label("Entire tree", "Hele stamboom")]])}
      {select("person", label("Main person", "Hoofdpersoon"), persons.map(p => [p.id, p.name || "—"]))}
      <label className="text-sm font-medium text-neutral-700">{label("Title", "Titel")}<input name="title" maxLength={100} defaultValue={values.title} placeholder={label("Automatic title", "Automatische titel")} className={field}/></label>
      {select("gensUp", label("Ancestor generations", "Generaties voorouders"), [["99", label("All generations", "Alle generaties")], ...Array.from({ length: 19 }, (_, i): [string, string] => [String(i + 1), String(i + 1)])])}
      {select("gensDown", label("Descendant generations", "Generaties nakomelingen"), [["99", label("All generations", "Alle generaties")], ...Array.from({ length: 19 }, (_, i): [string, string] => [String(i + 1), String(i + 1)])])}
      {select("facts", label("Facts on cards", "Gegevens op kaarten"), [["years", label("Birth & death years", "Geboorte- en sterfjaren")], ["names", label("Names only", "Alleen namen")], ["birth", label("Birth year only", "Alleen geboortejaar")], ["death", label("Death year only", "Alleen sterfjaar")]])}
      {select("style", label("Chart style", "Kaartstijl"), [["classic", label("Classic · colored accents", "Klassiek · kleuraccenten")], ["sepia", label("Heritage · warm sepia", "Erfgoed · warm sepia")], ["mono", label("Ink saver · monochrome", "Inktbesparing · zwart-wit")]])}
      {select("paper", label("Paper / printing method", "Papier / afdrukmethode"), [["a4", "A4 · 210 × 297 mm"], ["a3", "A3 · 297 × 420 mm"], ["letter", "US Letter · 8.5 × 11 in"], ["sheet", label("Poster · one continuous page", "Poster · één doorlopende pagina")]])}
      {select("orientation", label("Page orientation", "Afdrukstand"), [["auto", label("Automatic", "Automatisch")], ["landscape", label("Landscape", "Liggend")], ["portrait", label("Portrait", "Staand")]])}
      {select("size", label("Text size", "Tekstgrootte"), [["standard", label("Standard", "Standaard")], ["comfortable", label("Comfortable · more sheets", "Comfortabel · meer vellen")], ["large", label("Large · more sheets", "Groot · meer vellen")]])}
    </div>
    <input type="hidden" name="view" value={values.view}/>
    <p className="mt-4 text-xs leading-relaxed text-neutral-500">{label("Paper formats split large charts across sheets. Posters use the chart’s natural size. Generation limits apply to ancestors, descendants and combined charts; close family includes one generation each way. Up to 600 people per chart. Text may shrink when a chart exceeds 12 sheets. Poster orientation and text size follow the chart.", "Papierformaten verdelen grote kaarten over vellen. Posters gebruiken de natuurlijke kaartgrootte. Generatielimieten gelden voor voorouders, nakomelingen en gecombineerde kaarten; naaste familie bevat één generatie in beide richtingen. Maximaal 600 personen per kaart. Tekst kan verkleinen boven 12 vellen. Posterstand en tekstgrootte volgen de kaart.")}</p>
    <div className="mt-5 flex items-center gap-4"><button className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700">{label("Update preview", "Voorbeeld bijwerken")}</button><a href={action} className="text-sm text-neutral-500 hover:text-neutral-900">{label("Restore defaults", "Standaardinstellingen")}</a></div>
  </form>;
}
