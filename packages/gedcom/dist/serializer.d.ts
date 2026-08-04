import { type BuiltFamily } from "./fam-builder.js";
import type { GedcomDomain, GedcomWarning } from "./types.js";
export interface SerializeOptions {
    /** `1 FILE` — the download's own name. */
    fileName?: string;
    /** `0 @U1@ SUBM / 1 NAME` — who exported. */
    submitterName?: string;
    /**
     * `1 DATE` in the header. Omitted when absent, because a wall-clock read
     * inside the serializer would break determinism — the caller passes one
     * in if it wants one.
     */
    exportDate?: string;
    /** Record-level archived fragments, re-attached to their records. */
    fragments?: Array<{
        recordType: string;
        xref: string | null;
        raw: string;
    }>;
}
export interface SerializeResult {
    text: string;
    warnings: GedcomWarning[];
    counts: {
        persons: number;
        families: number;
        sources: number;
        events: number;
    };
}
export declare function serializeGedcom(domain: GedcomDomain, options?: SerializeOptions): SerializeResult;
export type { BuiltFamily };
