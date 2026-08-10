// URL builder for the changes feed.
//
// This used to live in ChangesList.tsx, a "use client" module. That was
// fine as long as only the client component called it — but page.tsx
// (a Server Component) also needs it for the "Back to the latest" link,
// and calling a named export of a client module from server code throws
// at runtime ("Attempted to call feedHref() from the server..."). It
// type-checks and builds fine, so the only page.tsx path that used it
// (pagination past page 1) crashed in production undetected. Keep this
// helper here, not back in ChangesList.tsx, and don't re-export it from
// a client module either — that reintroduces the same trap.

/** The changes feed URL, optionally filtered to one person. */
export function feedHref(treeId: string, personId: string | null): string {
  return personId
    ? `/t/${treeId}/changes?person=${personId}`
    : `/t/${treeId}/changes`;
}
