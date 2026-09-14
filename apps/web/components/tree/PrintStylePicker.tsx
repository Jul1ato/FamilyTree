import { polishUi } from "@/lib/i18n/inline";
import type { CSSProperties } from "react";
import type { Locale } from "@/lib/i18n/translations";
import type { PrintStyle } from "@/lib/tree/print-options";
import { PrintPersonCard } from "./PrintPersonCard";

const styles: Array<{ value: PrintStyle; en: [string, string]; nl: [string, string]; pl: [string, string] }> = [
  { value: "classic", pl: ["Klasyczny", "Nazwiska krojem szeryfowym z niebieskimi i różowymi akcentami."], en: ["Classic", "Serif names with blue and rose accents."], nl: ["Klassiek", "Schreefletters met blauwe en roze accenten."] },
  { value: "sepia", pl: ["Dziedzictwo", "Kremowe karty z ciepłymi brązowymi akcentami."], en: ["Heritage", "Cream cards with warm brown accents."], nl: ["Erfgoed", "Crèmekleurige kaarten met warmbruine accenten."] },
  { value: "mono", pl: ["Oszczędny wydruk", "Białe karty z czarnymi i szarymi obramowaniami."], en: ["Ink saver", "White cards with black and gray borders."], nl: ["Inktbesparing", "Witte kaarten met zwarte en grijze randen."] },
];

export function PrintStylePicker({ locale, value, onChange }: {
  locale: Locale;
  value: string;
  onChange: (style: PrintStyle) => void;
}) {
  const en = locale === "en";
  return (
    <fieldset className="mb-7 min-w-0 border-b border-neutral-200 pb-7">
      <legend className="mb-5 flex items-center gap-3 text-base font-semibold"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-900 text-sm text-white">2</span>{locale === "pl" ? polishUi("Choose a style") : (en ? "Choose a style" : "Kies een stijl")}</legend>
      <p className="mt-1 text-xs leading-relaxed text-neutral-500">
        {locale === "pl" ? polishUi("Style samples with fictional names and dates. Choose the look for your family chart.") : (en ? "Style samples with fictional names and dates. Choose the look for your family chart." : "Stijlvoorbeelden met verzonnen namen en datums. Kies de uitstraling voor uw familiekaart.")}
      </p>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {styles.map(({ value: style, ...copy }) => {
          const [name, description] = copy[locale];
          return (
            <label key={style} className="relative block min-w-0 cursor-pointer">
              <input
                type="radio"
                name="style"
                aria-label={name}
                value={style}
                checked={value === style}
                onChange={() => onChange(style)}
                className="peer sr-only"
              />
              <span className="block h-full overflow-hidden rounded-xl border border-neutral-200 bg-white p-3 peer-checked:border-neutral-900 peer-checked:ring-1 peer-checked:ring-neutral-900 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-neutral-900 hover:border-neutral-400">
                <span aria-hidden="true" className="block rounded-lg border border-neutral-100 bg-neutral-50 p-3">
                  <span className="mx-auto block max-w-[310px] bg-white px-2 pb-1 pt-3 shadow-sm">
                    <span className="block text-center font-serif text-sm font-semibold text-stone-900">{en ? "The de Vries family" : "Familie de Vries"}</span>
                    <svg viewBox="0 0 280 210" className="block w-full">
                      <path d="M125 88 V105 H155 V122" fill="none" stroke="#b6b0a9" strokeWidth="1.4" />
                      <foreignObject width="280" height="210">
                        <div style={{ position: "relative", width: 280, height: 210, "--s": 1 } as CSSProperties}>
                          <PrintPersonCard style={style} root={false} card={{ id: "sample-parent", name: "Willem de Vries", dates: "1918–1994", gender: "M", left: 20, top: 18 }} />
                          <PrintPersonCard style={style} root card={{ id: "sample-child", name: "Anna de Vries", dates: "1946–2021", gender: "V", left: 50, top: 122 }} />
                        </div>
                      </foreignObject>
                    </svg>
                  </span>
                </span>
                <span className="mt-3 flex items-center justify-between gap-2 text-sm font-semibold text-neutral-900">
                  {name}
                  <span aria-hidden="true" className={`flex h-5 w-5 items-center justify-center rounded-full border ${value === style ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300"}`}>
                    {value === style ? <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2"><path d="m3 8 3 3 7-7" /></svg> : null}
                  </span>
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-neutral-600">{description}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
