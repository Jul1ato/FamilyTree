import type { Investigation, Evidence } from "./contracts";
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function researchPacket(i: Investigation, evidence: Evidence[]) {
  return {
    format: "stamboom-research-v1",
    exportedAt: new Date().toISOString(),
    investigation: i,
    evidence,
    notice:
      "Research hypotheses are not accepted tree facts. Original wording, uncertainty, and citations are preserved.",
  };
}
export function researchHtml(i: Investigation, evidence: Evidence[]) {
  const e = escape;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${e(i.title)}</title><style>body{max-width:850px;margin:3rem auto;padding:0 1.5rem;font:17px/1.6 system-ui;color:#172923}h1,h2{line-height:1.2}article{border-top:1px solid #ccc;margin-top:2rem;padding-top:1rem}pre{white-space:pre-wrap;font:inherit}small{color:#555}a{color:#176747}</style><h1>${e(i.title)}</h1><p>${e(i.state.outcome)}</p><small>Hypotheses require review. Exported ${e(new Date().toISOString())}.</small><h2>Research notes</h2><pre>${e(i.state.notes)}</pre>${evidence
    .map(
      (source) =>
        `<article><h2>${e(source.hit.title)}</h2><p>${e(source.hit.archive)} · ${e(source.hit.locator)}</p>${/^https?:\/\//.test(source.hit.url) ? `<a href="${e(source.hit.url)}">Original source</a>` : ""}<pre>${e(source.plan?.record.transcript || source.hit.snippet)}</pre>${source.claims.map((c) => `<p><b>${e(c.ref)} / ${e(c.field)}</b>: ${e(c.original)}<br><small>${e(c.id)} · ${e(c.uncertainty)}</small></p>`).join("")}${i.state.assessments
          .filter((a) => a.evidenceId === source.id)
          .map(
            (a) =>
              `<p><b>${e(a.status)}</b>: ${e(a.explanation)}<br><small>${e(a.evidenceIds.join(", "))}</small></p>`,
          )
          .join("")}</article>`,
    )
    .join(
      "",
    )}<h2>Search history</h2>${i.state.searches.map((s) => `<p>${e(s.query.text)} · ${e(s.status)} · ${s.count} results${s.next !== null ? " · more pages available" : ""}</p>`).join("")}</html>`;
}
