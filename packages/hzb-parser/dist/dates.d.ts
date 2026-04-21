export interface HazaDate {
    raw: string;
    decoded: string | null;
}
export declare function parseHazaDate(raw: string): HazaDate;
