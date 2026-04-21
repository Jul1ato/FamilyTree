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
    marriage: "H" | "";
    marriagePlace: string;
    period: HazaDate;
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
export interface ParseResult {
    persons: Person[];
    relations: Relation[];
    places: Place[];
    report: QualityReport;
    tables: HzbTable[];
}
export declare function buildDomain(tables: HzbTable[]): ParseResult;
