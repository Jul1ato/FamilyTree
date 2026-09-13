/** Capability/access statements, not invented collection counts or coverage. */
export const COLLECTIONS = [
  {
    id: "szukaj",
    name: "Szukaj w Archiwach",
    region: "Poland",
    access: "manual_only",
    capabilities: [],
    coverage:
      "Polish archival descriptions and scans. Manual search only; automated access has not been verified.",
    url: "https://www.szukajwarchiwach.gov.pl/",
    rights: "Collection-specific rights. No automated ingestion enabled.",
  },
  {
    id: "geneteka",
    name: "Geneteka",
    region: "Poland",
    access: "manual_only",
    capabilities: [],
    coverage:
      "Polish vital-record indexes; scans are not always available. Manual search only.",
    url: "https://geneteka.genealodzy.pl/",
    rights: "PTG database terms apply. No automated ingestion enabled.",
  },
  {
    id: "openarch",
    name: "Open Archives",
    region: "Netherlands and connected archives",
    access: "available",
    capabilities: ["records", "fulltext", "pagination", "structured records"],
    coverage:
      "Coverage varies by archive and collection. Scans and transcriptions are not universal.",
    url: "https://www.openarchieven.nl/",
    rights: "Cite the holding archive; image reuse is source-specific.",
  },
  {
    id: "wikitree",
    name: "WikiTree",
    region: "International",
    access: "available",
    capabilities: ["external tree leads"],
    coverage:
      "Contributor conclusions; inspect the underlying sources before using a fact.",
    url: "https://www.wikitree.com/",
    rights:
      "Public profiles through the existing adapter; source documents retain their own rights.",
  },
  {
    id: "familysearch",
    name: "FamilySearch",
    region: "International",
    access: "agreement_required",
    capabilities: [],
    coverage:
      "Direct integration pending approved access; not included in automated searches.",
    url: "https://www.familysearch.org/",
    rights: "Application approval and collection-specific rights required.",
  },
  {
    id: "kb",
    name: "KB / Delpher",
    region: "Netherlands",
    access: "review_required",
    capabilities: [],
    coverage:
      "Newspapers and notices: integration candidate, not currently searchable here.",
    url: "https://www.delpher.nl/",
    rights: "Dataset-specific access and reuse review required.",
  },
  {
    id: "cbg",
    name: "CBG / WieWasWie",
    region: "Netherlands",
    access: "review_required",
    capabilities: [],
    coverage:
      "Catalog and access diligence pending; manual requests may be required.",
    url: "https://cbg.nl/",
    rights: "No subscription, API, or paid request entitlement assumed.",
  },
  {
    id: "oorlogsbronnen",
    name: "Oorlogsbronnen",
    region: "Netherlands, wartime",
    access: "review_required",
    capabilities: [],
    coverage: "Linked-data integration candidate; holding-source rights vary.",
    url: "https://www.oorlogsbronnen.nl/",
    rights: "Review individual datasets before ingestion or AI processing.",
  },
] as const;
