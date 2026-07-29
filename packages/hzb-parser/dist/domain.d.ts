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
    notes: string;
}
export interface Place {
    id: number;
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
export type EventKind = "baptism" | "burial" | "cremation" | "profession" | "residence" | "marriage_banns" | "divorce" | "witness_baptism" | "alias" | "origin" | "other";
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
