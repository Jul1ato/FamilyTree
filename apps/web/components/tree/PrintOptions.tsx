"use client";

import { useState } from "react";
import Form from "next/form";
import type { Locale } from "@/lib/i18n/translations";

export function PrintOptions({ locale, values, persons, action }: {
  locale: Locale;
  values: Record<string, string>;
  persons: Array<{ id: string; name: string }>;
  action: string;
}) {
  const [person, setPerson] = useState(values.person);
  const [personQuery, setPersonQuery] = useState("");
  const selectedPerson = persons.find(p => p.id === person);
  const query = personQuery.trim().toLocaleLowerCase();
  // Keep the DOM bounded even for archives containing tens of thousands of
  // people. The selected person stays available while searching another name.
  const matches = persons.filter(p => p.id !== person && (!query || p.name.toLocaleLowerCase().includes(query))).slice(0, 50);
  const shownPersons = selectedPerson ? [selectedPerson, ...matches] : matches;
  const [chart, setChart] = useState(values.chart);
  const [printing, setPrinting] = useState(values.paper !== "sheet");
  const en = locale === "en";
  const label = (english: string, dutch: string) => en ? english : dutch;
  const field = "mt-1.5 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900";
  const charts = [["current", label("Current tree view", "Huidige boomweergave")], ["ancestors", label("Ancestors", "Voorouders")], ["descendants", label("Descendants & partners", "Nakomelingen en partners")], ["hourglass", label("Ancestors & descendants", "Voorouders en nakomelingen")], ["close", label("Close family", "Naaste familie")], ["everyone", label("Entire tree", "Hele stamboom")]];
  function select(name: string, title: string, options: Array<[string, string]>) {
    return <label className="text-sm font-medium text-neutral-700">{title}<select name={name} defaultValue={values[name]} className={field}>{options.map(([v, text]) => <option value={v} key={v}>{text}</option>)}</select></label>;
  }
  function heading(step: number, title: string) {
    return <legend className="mb-5 flex items-center gap-3 text-base font-semibold"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-900 text-sm text-white">{step}</span>{title}</legend>;
  }
  const generations: Array<[string, string]> = [["99", label("All generations", "Alle generaties")], ...Array.from({ length: 19 }, (_, i): [string, string] => [String(i + 1), String(i + 1)])];
  return <Form action={action} prefetch={false} className="print-hide print-aside rounded-2xl border border-neutral-200 bg-white p-6 sm:p-8">
    <div className="mb-8"><h1 className="text-2xl font-semibold">{label("Create a family chart", "Maak een familiekaart")}</h1><p className="mt-2 text-sm text-neutral-500">{label("Choose a chart, make it yours, and save it as a PDF.", "Kies een kaart, maak hem persoonlijk en bewaar hem als PDF.")}</p></div>
    <fieldset className="mb-7 border-b border-neutral-200 pb-7">
      {heading(1, label("Choose your chart", "Kies je kaart"))}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{charts.map(([value, title]) => <label key={value} className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-sm ${chart === value ? "border-neutral-900 bg-neutral-50 font-medium" : "border-neutral-200 hover:bg-neutral-50"}`}><input type="radio" name="chart" value={value} checked={chart === value} onChange={() => setChart(value)} className="accent-neutral-900"/>{title}</label>)}</div>
    </fieldset>
    <fieldset className="mb-7 border-b border-neutral-200 pb-7">
      {heading(2, label("Choose a style", "Kies een stijl"))}
      <div className="grid grid-cols-3 gap-3">{([["classic", label("Classic", "Klassiek"), "#fafaf9", "#c5d5de"], ["sepia", label("Heritage", "Erfgoed"), "#f5eddb", "#b9a57d"], ["mono", label("Minimal", "Minimaal"), "#ffffff", "#a3a3a3"]]).map(([value, title, bg, accent]) => <label key={value} className="cursor-pointer"><input type="radio" name="style" value={value} defaultChecked={values.style === value} className="peer sr-only"/><div className="rounded-xl border border-neutral-200 p-3 text-center peer-checked:border-neutral-900 peer-checked:ring-1 peer-checked:ring-neutral-900 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4"><svg viewBox="0 0 180 85" className="mb-2 w-full rounded-md" style={{ background: bg }} aria-hidden="true"><path d="M50 28V43H130V28M90 43V58" fill="none" stroke={accent} strokeWidth="2"/>{[[30, 12], [110, 12], [70, 58]].map(([x, y]) => <g key={x}><rect x={x} y={y} width="40" height="20" rx="3" fill={bg} stroke={accent}/><path d={`M${x + 8} ${y + 8}h24m-24 5h15`} stroke={accent}/></g>)}</svg><span className="text-sm font-medium">{title}</span></div></label>)}</div>
    </fieldset>
    <fieldset>
      {heading(3, label("Make it yours", "Maak hem persoonlijk"))}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
        <label className="text-sm font-medium text-neutral-700">{label("Find a person", "Zoek een persoon")}
          <input type="search" value={personQuery} onChange={e => setPersonQuery(e.target.value)} placeholder={label("Search by name", "Zoek op naam")} className={field} />
        </label>
        <label className="mt-2 block text-sm font-medium text-neutral-700">{label("Main person", "Hoofdpersoon")}
          <select name="person" value={person} onChange={e => setPerson(e.target.value)} className={field}>
            {shownPersons.map(p => <option key={p.id} value={p.id}>{p.name || "—"}</option>)}
          </select>
        </label>
        <p className="mt-1 text-xs text-neutral-500">{label("Up to 50 matches. Search to find anyone in the tree.", "Maximaal 50 resultaten. Zoek om iedereen in de boom te vinden.")}</p>
      </div>
        <label className="text-sm font-medium text-neutral-700">{label("Title", "Titel")}<input name="title" maxLength={100} defaultValue={values.title} placeholder={label("Automatic title", "Automatische titel")} className={field}/></label>
        {select("facts", label("Details to include", "Gegevens op de kaart"), [["years", label("Birth & death years", "Geboorte- en sterfjaren")], ["names", label("Names only", "Alleen namen")], ["birth", label("Birth year only", "Alleen geboortejaar")], ["death", label("Death year only", "Alleen sterfjaar")]])}
        {["current", "ancestors", "hourglass"].includes(chart) ? select("gensUp", label("Ancestor generations", "Generaties voorouders"), generations) : <input type="hidden" name="gensUp" value={values.gensUp}/>}
        {["current", "descendants", "hourglass"].includes(chart) ? select("gensDown", label("Descendant generations", "Generaties nakomelingen"), generations) : <input type="hidden" name="gensDown" value={values.gensDown}/>}
      </div>
    </fieldset>
    <div className="mt-6 border-t border-neutral-200 pt-5">
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-neutral-600"><input type="checkbox" checked={printing} onChange={e => setPrinting(e.target.checked)} className="accent-neutral-900"/>{label("Print on paper", "Afdrukken op papier")}</label>
      {printing ? <div className="mt-4 rounded-lg bg-neutral-50 p-4"><div className="grid gap-4 sm:grid-cols-3">
        {select("paper", label("Paper size", "Papierformaat"), [["a4", "A4"], ["a3", "A3"], ["letter", "US Letter"]])}
        {select("orientation", label("Orientation", "Afdrukstand"), [["auto", label("Automatic", "Automatisch")], ["landscape", label("Landscape", "Liggend")], ["portrait", label("Portrait", "Staand")]])}
        {select("size", label("Text size", "Tekstgrootte"), [["standard", label("Standard", "Standaard")], ["comfortable", label("Comfortable", "Comfortabel")], ["large", label("Large", "Groot")]])}
      </div><p className="mt-3 text-xs text-neutral-500">{label("Large charts are split across sheets. Update the preview to apply your print settings.", "Grote kaarten worden over vellen verdeeld. Werk het voorbeeld bij om je afdrukinstellingen toe te passen.")}</p></div> : <input type="hidden" name="paper" value="sheet"/>}
    </div>
    <input type="hidden" name="view" value={values.view}/>
    <div className="mt-6 flex items-center gap-4"><button className="rounded-lg bg-neutral-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-neutral-700">{label("Generate chart", "Kaart maken")}</button><a href={action} className="text-sm text-neutral-500 hover:text-neutral-900">{label("Restore defaults", "Standaardinstellingen")}</a></div>
  </Form>;
}
