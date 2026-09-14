"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import { buildIndexes } from "@/lib/tree/indexes";
import { withCreatedPerson } from "@/lib/tree/created-person";
import type { TreePayload, TreePerson, TreeRelation } from "@/lib/tree/types";
import { PersonPageShare } from "./PersonPageShare";
import { PersonDrawer } from "./PersonDrawer";

export function PersonPage({ treeId, personId, initialPayload, canManagePrivacy, canEdit }: {
  treeId: string;
  personId: string;
  initialPayload: TreePayload;
  canManagePrivacy: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const t = useT();
  const [payload, setPayload] = useState(initialPayload);
  const currentPayload = useRef(payload);
  useLayoutEffect(() => { currentPayload.current = payload; }, [payload]);
  const [editError, setEditError] = useState(false);
  const editController = useRef<AbortController | null>(null);
  useEffect(() => () => editController.current?.abort(), []);
  const prepareEdit = useCallback(async () => {
    editController.current?.abort();
    const controller = new AbortController();
    editController.current = controller;
    setEditError(false);
    try {
      const response = await fetch(`/api/trees/${treeId}/payload${canManagePrivacy ? "?includeHidden=1" : ""}`, { cache: "no-store", signal: controller.signal });
      if (response.status === 401 || response.status === 403) {
        setPayload({ persons: [], relations: [] });
        window.dispatchEvent(new CustomEvent("familytree-access-denied", { detail: { treeId } }));
        return false;
      }
      if (!response.ok) throw new Error("edit_context_failed");
      const { payload: complete } = await response.json() as { payload: TreePayload };
      if (controller.signal.aborted) return false;
      if (!complete.persons.some(person => person.id === personId)) {
        setPayload({ persons: [], relations: [] });
        router.refresh();
        return false;
      }
      const selected = complete.persons.find(person => person.id === personId)!;
      const loadedSelected = currentPayload.current.persons.find(person => person.id === personId);
      const detailsCurrent = loadedSelected?.updatedAt === selected.updatedAt && loadedSelected.notes !== null;
      // Preserve lazily loaded detail fields only if their optimistic version
      // still matches this current server read. All edit/approval saves retain
      // their existing permission and revision checks.
      setPayload(previous => {
        const byId = new Map(previous.persons.map(person => [person.id, person]));
        return { ...complete, persons: complete.persons.map(person => {
        const loaded = byId.get(person.id);
        return loaded?.updatedAt === person.updatedAt ? { ...person, notes: loaded.notes, birthRaw: loaded.birthRaw, deathRaw: loaded.deathRaw } : person;
      }) }; });
      // If the person changed, let the drawer refresh detail fields before
      // enabling Edit again; never mount a blank notes editor on a new version.
      return detailsCurrent;
    } catch {
      if (!controller.signal.aborted) setEditError(true);
      return false;
    }
  }, [treeId, personId, canManagePrivacy, router]);
  const indexes = useMemo(() => buildIndexes(payload), [payload]);
  const person = indexes.personById.get(personId) ?? null;
  const changed = useCallback(() => window.dispatchEvent(new CustomEvent("tree-server-changed", { detail: { treeId } })), [treeId]);
  const relatives = (ids?: string[]) => (ids ?? []).flatMap((id) => {
    const relative = indexes.personById.get(id);
    return relative ? [relative] : [];
  });
  const backToTree = useCallback(() => router.push(`/t/${treeId}/tree-v6/${personId}`), [router, treeId, personId]);
  const patchPerson = useCallback((updated: TreePerson) => {
    if (currentPayload.current.persons.find(person => person.id === updated.id)?.updatedAt !== updated.updatedAt) changed();
    setPayload((previous) => ({ ...previous, persons: previous.persons.map((p) => p.id === updated.id ? updated : p) }));
  }, [changed]);
  const patchRelations = useCallback((add: TreeRelation[], remove: TreeRelation[]) => {
    changed();
    const key = (relation: TreeRelation) => `${relation[0]},${relation[1]},${relation[2]}`;
    const removed = new Set(remove.map(key));
    setPayload((previous) => ({ ...previous, relations: [...previous.relations.filter((r) => !removed.has(key(r))), ...add] }));
  }, [changed]);

  return (
    <main data-perf-ready={!!person} className="min-h-full bg-neutral-50 px-3 py-5 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-4xl">
        <div className="mb-3 flex justify-end"><PersonPageShare treeId={treeId} personId={personId} /></div>
        {editError ? <p role="alert" className="mb-3 text-sm text-red-700">{t("personEditContextFailed")}</p> : null}
        <PersonDrawer onPrepareEdit={prepareEdit} presentation="page" treeId={treeId} person={person}
          relations={{ parents: relatives(indexes.parentsOf.get(personId)), partners: relatives(indexes.partnersOf.get(personId)), children: relatives(indexes.childrenOf.get(personId)) }}
          allPersons={payload.persons} indexes={indexes} canManagePrivacy={canManagePrivacy} canEdit={canEdit}
          onFocus={(id) => router.push(`/t/${treeId}/persons/${id}`)}
          onClose={backToTree} onPatchPerson={patchPerson} onPatchRelations={patchRelations}
          onPersonCreated={(created, relations) => { changed(); setPayload((previous) => withCreatedPerson(previous, created, relations)); }}
          onBulkHide={(ids) => { changed(); setPayload((previous) => ({ ...previous, persons: previous.persons.map((p) => ids.includes(p.id) ? { ...p, hidden: true } : p) })); }}
        />
      </div>
    </main>
  );
}
