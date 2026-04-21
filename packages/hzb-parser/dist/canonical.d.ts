import { ParseResult, Person } from "./domain.js";
export interface CanonicalPerson {
    i: number;
    n: string;
    g: string;
    bp?: string;
    dp?: string;
    a?: string;
}
export interface Canonical {
    p: CanonicalPerson[];
    r: Array<[number, number, number]>;
}
export declare function toCanonical(result: ParseResult): Canonical;
export type { Person };
