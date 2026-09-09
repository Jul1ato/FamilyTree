import type { Topic } from "./types";
export const topicLabels: Record<Topic, [string, string]> = {
  overview: ["Overview", "Overzicht"],
  relationships: ["Relationships", "Relaties"],
  places: ["Places", "Plaatsen"],
  ages: ["Ages", "Leeftijden"],
  births: ["Births", "Geboorten"],
  marriages: ["Marriages", "Huwelijken"],
  children: ["Children", "Kinderen"],
  endings: ["Divorces & separations", "Scheidingen & relatie-einden"],
};
// Each definition explains the unit counted, not just the chart's appearance.
export const metricLabels: Record<string, [string, string, string, string]> = {
  gender: [
    "Recorded gender",
    "Geregistreerd geslacht",
    "People by recorded gender; X means unknown.",
    "Personen naar geregistreerd geslacht; X betekent onbekend.",
  ],
  status: [
    "Living, deceased or unknown",
    "Levend, overleden of onbekend",
    "Explicit recorded status; an absent death date does not establish living status.",
    "Expliciet geregistreerde status; geen overlijdensdatum betekent niet automatisch levend.",
  ],
  surname: [
    "Common surnames",
    "Veelvoorkomende achternamen",
    "People per normalized recorded surname.",
    "Personen per genormaliseerde geregistreerde achternaam.",
  ],
  firstName: [
    "Common first names",
    "Veelvoorkomende voornamen",
    "People per normalized recorded first-name field.",
    "Personen per genormaliseerd voornaamveld.",
  ],
  completeness: [
    "Record coverage",
    "Volledigheid",
    "People by how many of birth date/place and death date/place are recorded (0–4). Death details may not apply to living people.",
    "Personen naar het aantal ingevulde geboorte- en overlijdensdata en -plaatsen (0–4). Overlijdensgegevens zijn niet van toepassing op levenden.",
  ],
  partnership: [
    "Partnership types",
    "Relatietypen",
    "Distinct recorded couples with at least one person in this selection.",
    "Unieke geregistreerde paren met minstens één persoon in deze selectie.",
  ],
  groups: [
    "Connected family groups",
    "Verbonden familiegroepen",
    "Number of connected groups by group size, within this selection.",
    "Aantal verbonden groepen naar groepsgrootte, binnen deze selectie.",
  ],
  ancestors: [
    "Recorded ancestors",
    "Geregistreerde voorouders",
    "Unique reachable ancestors of the selected person, excluding that person. Uses the visible recorded graph, independently of year filters.",
    "Unieke bereikbare voorouders van de gekozen persoon, zonder die persoon. Gebaseerd op zichtbare relaties, onafhankelijk van jaarfilters.",
  ],
  descendants: [
    "Recorded descendants",
    "Geregistreerde nakomelingen",
    "Unique reachable descendants of the selected person, excluding that person. Uses the visible recorded graph, independently of year filters.",
    "Unieke bereikbare nakomelingen van de gekozen persoon, zonder die persoon. Gebaseerd op zichtbare relaties, onafhankelijk van jaarfilters.",
  ],
  birthPlace: [
    "Birth places",
    "Geboorteplaatsen",
    "People per normalized recorded birth place; historical spellings are not merged.",
    "Personen per genormaliseerde geboorteplaats; historische spellingen worden niet samengevoegd.",
  ],
  deathPlace: [
    "Death places",
    "Overlijdensplaatsen",
    "People per normalized recorded death place.",
    "Personen per genormaliseerde overlijdensplaats.",
  ],
  placeChange: [
    "Birth and death locations",
    "Geboorte- en overlijdenslocaties",
    "Compare recorded place names. Different names do not prove migration.",
    "Vergelijk geregistreerde plaatsnamen. Verschillende namen bewijzen geen migratie.",
  ],
  lifespan: [
    "Recorded lifespan",
    "Geregistreerde levensduur",
    "People by completed years at death. A range expresses date uncertainty; this is not population life expectancy.",
    "Personen naar voltooide levensjaren bij overlijden. Een bereik geeft datumonzekerheid aan; dit is geen levensverwachting.",
  ],
  currentAge: [
    "Current age",
    "Huidige leeftijd",
    "People explicitly recorded as living, by completed years on the calculation date.",
    "Personen expliciet geregistreerd als levend, naar voltooide jaren op de berekendatum.",
  ],
  longest: [
    "Longest recorded lives",
    "Langste geregistreerde levens",
    "Up to ten people ranked by the lower bound of completed years at death. Overlapping ranges do not establish a definitive ranking.",
    "Maximaal tien personen gerangschikt op de ondergrens van voltooide jaren bij overlijden. Overlappende bereiken geven geen zekere rangorde.",
  ],
  birthDecade: [
    "Births by decade",
    "Geboorten per decennium",
    "People with usable birth years, grouped by decade starting at the displayed year.",
    "Personen met bruikbare geboortejaren, per decennium vanaf het getoonde jaar.",
  ],
  birthMonth: [
    "Birth months",
    "Geboortemaanden",
    "People whose recorded birth date specifies a month.",
    "Personen met een geboortedatum waarin de maand bekend is.",
  ],
  unions: [
    "Recorded unions",
    "Geregistreerde verbintenissen",
    "Distinct couples by recorded type; unknown types are not assumed to be marriages.",
    "Unieke paren naar geregistreerd type; onbekende typen gelden niet automatisch als huwelijk.",
  ],
  marriageDecade: [
    "Marriage timing",
    "Huwelijken in de tijd",
    "Couples explicitly recorded as civil or church marriages, by decade.",
    "Paren expliciet geregistreerd als burgerlijk of kerkelijk huwelijk, per decennium.",
  ],
  marriageAge: [
    "Age at marriage",
    "Leeftijd bij huwelijk",
    "One observation per selected spouse per recorded marriage; ranges preserve partial date precision.",
    "Eén waarneming per geselecteerde echtgenoot per geregistreerd huwelijk; bereiken behouden datumonzekerheid.",
  ],
  unionCount: [
    "Unions per person",
    "Verbintenissen per persoon",
    "Selected people by distinct recorded partner count. Zero means no union recorded, not single.",
    "Geselecteerde personen naar aantal geregistreerde partners. Nul betekent geen verbintenis geregistreerd, niet ongehuwd.",
  ],
  childCount: [
    "Recorded children per parent",
    "Geregistreerde kinderen per ouder",
    "Selected people by unique recorded children, including visible children outside the selection. Zero does not establish childlessness.",
    "Geselecteerde personen naar unieke geregistreerde kinderen, inclusief zichtbare kinderen buiten de selectie. Nul bewijst geen kinderloosheid.",
  ],
  firstChildAge: [
    "Age at first recorded child",
    "Leeftijd bij eerste geregistreerde kind",
    "Selected recorded parents; requires usable dates for all recorded children and unambiguous birth order.",
    "Geselecteerde geregistreerde ouders; vereist bruikbare data voor alle geregistreerde kinderen en een duidelijke geboortevolgorde.",
  ],
  endings: [
    "Recorded partnership endings",
    "Geregistreerde relatie-einden",
    "Distinct couples by whether an ending is recorded. An ending alone is not a divorce.",
    "Unieke paren naar geregistreerd relatie-einde. Een relatie-einde is op zichzelf geen scheiding.",
  ],
  endDecade: [
    "Partnership ending dates",
    "Relatie-einden in de tijd",
    "Ended couples with known end years, by decade.",
    "Beëindigde relaties met bekend eindjaar, per decennium.",
  ],
  duration: [
    "Known union durations",
    "Bekende relatieduren",
    "Ended couples with usable start and end dates, in completed years or bounded ranges.",
    "Beëindigde relaties met bruikbare begin- en einddatum, in voltooide jaren of bereiken.",
  ],
  divorces: [
    "Explicit divorce records",
    "Expliciete scheidingsregistraties",
    "Explicit divorce events, counted once per linked couple. Unlinked events remain separate records.",
    "Expliciete scheidingen, eenmaal geteld per gekoppeld paar. Niet-gekoppelde gebeurtenissen blijven afzonderlijke registraties.",
  ],
  divorceDecade: [
    "Divorce timing",
    "Scheidingen in de tijd",
    "Deduplicated explicit divorce records with known years, by decade.",
    "Ontdubbelde expliciete scheidingsregistraties met bekend jaar, per decennium.",
  ],
};
const buckets: Record<string, [string, string]> = {
  M: ["Male", "Man"],
  V: ["Female", "Vrouw"],
  X: ["Unknown", "Onbekend"],
  living: ["Living", "Levend"],
  deceased: ["Deceased", "Overleden"],
  unknown: ["Unknown", "Onbekend"],
  same: ["Same recorded place", "Dezelfde geregistreerde plaats"],
  different: [
    "Different recorded places",
    "Verschillende geregistreerde plaatsen",
  ],
  married: ["Civil marriage", "Burgerlijk huwelijk"],
  church_married: ["Church marriage", "Kerkelijk huwelijk"],
  betrothed: ["Betrothed", "Verloofd"],
  partnership: ["Partnership", "Partnerschap"],
  living_together: ["Living together", "Samenwonend"],
  lat: ["Living apart together", "LAT-relatie"],
  extramarital: ["Extramarital", "Buitenechtelijk"],
  other: ["Other", "Overig"],
  no_end: ["No ending recorded", "Geen einde geregistreerd"],
  ended: ["Ending recorded", "Einde geregistreerd"],
  divorce: ["Divorce recorded", "Scheiding geregistreerd"],
  ancestors: ["Ancestors", "Voorouders"],
  descendants: ["Descendants", "Nakomelingen"],
};
export const bucketLabel = (key: string, nl: boolean) =>
  buckets[key]?.[nl ? 1 : 0] ?? key;
export const metricTitle = (id: string, nl: boolean) =>
  metricLabels[id]?.[nl ? 1 : 0] ?? id;
export const metricMethod = (id: string, nl: boolean) =>
  metricLabels[id]?.[nl ? 3 : 2] ?? "";
