import { HzbTable } from "./tables.js";
import { HazaDate } from "./dates.js";
export type RelationType = 1 | 2 | 3 | 9 | "other";
export interface Person {
    id: number;
    name: string;
    firstName: string;
    middleName: string;
    surname: string;
    nickname: string;
    gender: "M" | "V" | "";
    birthPlace: string;
    deathPlace: string;
    birth: HazaDate;
    death: HazaDate;
    alive: "J" | "N" | "";
    notes: string;
    isPlaceholder: boolean;
    deathDateIsBurial: boolean;
    rawRow: string[];
}
export interface Relation {
    id: number;
    person1: number;
    person2: number;
    type: RelationType;
    rawType: string;
    marriage: "H" | "R" | "K" | "I" | "";
    marriagePlace: string;
    period: HazaDate;
    periodEnd: HazaDate;
    notes: string;
}
export interface Place {
    name: string;
}
export interface QualityReport {
    declaredPersonCount: number;
    parsedPersonCount: number;
    duplicatePersonIds: Array<{
        id: number;
        kept: string;
        dropped: string;
    }>;
    duplicateRelationRows: number;
    declaredRelationCount: number;
    parsedRelationCount: number;
    orphanRelations: Array<{
        id: number;
        missingPerson: number;
    }>;
    personsWithManyParents: Array<{
        id: number;
        parentCount: number;
    }>;
    placeholders: number;
    unknownRelationTypes: Record<string, number>;
}
export type EventKind = "baptism" | "burial" | "cremation" | "profession" | "residence" | "marriage_banns" | "church_wedding" | "divorce" | "witness_baptism" | "marriage_witness" | "stillborn" | "death_circumstance" | "alias" | "origin" | "other";
export type PartnerRelationshipType = "married" | "church_married" | "betrothed" | "partnership" | "living_together" | "lat" | "extramarital" | "other";
/**
 * Derive a partner relationship type from the two Haza source columns.
 *
 * Shared by the importer (fresh seed) and the enrichment tool (fill-only
 * backfill of an existing tree) so both can never disagree.
 *
 * HUWELIJK records the ceremony and wins when it names one: H = civil
 * marriage, K = church marriage, I = banns/betrothal. Otherwise RELATIE
 * (a SOORTRELATIE.ID) carries the semantics: 1 "is gehuwd met",
 * 2 "is partner van", 9 "woont samen met", 10 "heeft een homofiele
 * relatie met", 11 "heeft een buitenechtelijke relatie met",
 * 12 "heeft een LAT-relatie met". HUWELIJK=R ("relatie") is the last
 * resort — it only says the relation was never a marriage.
 *
 * Returns null when the source records nothing usable. Null means "never
 * recorded" downstream, which is the only state enrichment may fill.
 */
export declare function partnerRelationshipTypeFor(rawType: string, marriage: Relation["marriage"]): PartnerRelationshipType | null;
export declare function relationshipTypeRaw(rawType: string, marriage: Relation["marriage"]): string;
export interface RelationEnd {
    relationId: number;
    date: HazaDate;
    placeText: string;
}
export interface LifeEvent {
    id: number;
    personId: number | null;
    relationId: number | null;
    kind: EventKind;
    date: HazaDate;
    dateEnd: HazaDate;
    placeText: string;
    area: string;
    houseNumber: string;
    profession: string;
    residence: string;
    specification: string;
    ageAtEvent: number | null;
    isPrimary: boolean;
    info: string;
}
export interface ParseResult {
    persons: Person[];
    relations: Relation[];
    places: Place[];
    events: LifeEvent[];
    relationEnds: RelationEnd[];
    relationTypeLabels: Record<string, string>;
    report: QualityReport;
    tables: HzbTable[];
}
export declare function normalizeSurname(raw: string): {
    surname: string;
    changed: boolean;
};
export declare function extractNickname(name: string, firstName: string, middleName: string, existingNickname: string): {
    name: string;
    firstName: string;
    middleName: string;
    nickname: string;
    changed: boolean;
};
export declare function buildDomain(tables: HzbTable[], memoSection?: string): ParseResult;
