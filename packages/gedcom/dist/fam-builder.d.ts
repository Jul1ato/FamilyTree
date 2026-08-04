import type { GedcomEdge, GedcomPerson, GedcomWarning } from "./types.js";
export interface BuiltFamily {
    /** Assigned by the serializer; stable given the same input. */
    xref: string;
    husb: string | null;
    wife: string | null;
    /** Spouses in slot-independent order, for sorting and lookups. */
    spouses: string[];
    children: string[];
    /** The partner/lives_with edge this family represents, if any. */
    edge: GedcomEdge | null;
}
export interface BuildFamiliesResult {
    families: BuiltFamily[];
    warnings: GedcomWarning[];
    /** person xref → FAMS xrefs (as spouse). */
    fams: Map<string, string[]>;
    /** person xref → FAMC xrefs (as child). */
    famc: Map<string, string[]>;
}
export declare function buildFamilies(persons: GedcomPerson[], edges: GedcomEdge[]): BuildFamiliesResult;
