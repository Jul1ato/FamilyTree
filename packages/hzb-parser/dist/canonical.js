export function toCanonical(result) {
    const p = result.persons.map((person) => {
        const c = {
            i: person.id,
            n: person.name,
            g: person.gender,
        };
        if (person.birthPlace)
            c.bp = person.birthPlace;
        if (person.deathPlace)
            c.dp = person.deathPlace;
        if (person.alive)
            c.a = person.alive;
        return c;
    });
    const r = [];
    for (const rel of result.relations) {
        const t = typeof rel.type === "number" ? rel.type : 0;
        if (t === 0)
            continue; // skip "other" in the canonical snapshot
        r.push([rel.person1, rel.person2, t]);
    }
    return { p, r };
}
