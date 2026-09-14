"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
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
  const [payload, setPayload] = useState(initialPayload);
  const indexes = useMemo(() => buildIndexes(payload), [payload]);
  const person = indexes.personById.get(personId) ?? null;
  const relatives = (ids?: string[]) => (ids ?? []).flatMap((id) => {
    const relative = indexes.personById.get(id);
    return relative ? [relative] : [];
  });
  const backToTree = useCallback(() => router.push(`/t/${treeId}/tree-v6/${personId}`), [router, treeId, personId]);
  const patchPerson = useCallback((updated: TreePerson) => {
    setPayload((previous) => ({ ...previous, persons: previous.persons.map((p) => p.id === updated.id ? updated : p) }));
  }, []);
  const patchRelations = useCallback((add: TreeRelation[], remove: TreeRelation[]) => {
    const key = (relation: TreeRelation) => `${relation[0]},${relation[1]},${relation[2]}`;
    const removed = new Set(remove.map(key));
    setPayload((previous) => ({ ...previous, relations: [...previous.relations.filter((r) => !removed.has(key(r))), ...add] }));
  }, []);

  return (
    <main className="min-h-full bg-neutral-50 px-3 py-5 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-4xl">
        <div className="mb-3 flex justify-end"><PersonPageShare treeId={treeId} personId={personId} /></div>
        <PersonDrawer presentation="page" treeId={treeId} person={person}
          relations={{ parents: relatives(indexes.parentsOf.get(personId)), partners: relatives(indexes.partnersOf.get(personId)), children: relatives(indexes.childrenOf.get(personId)) }}
          allPersons={payload.persons} indexes={indexes} canManagePrivacy={canManagePrivacy} canEdit={canEdit}
          onFocus={(id) => router.push(`/t/${treeId}/persons/${id}`)}
          onClose={backToTree} onPatchPerson={patchPerson} onPatchRelations={patchRelations}
          onPersonCreated={(created, relations) => setPayload((previous) => withCreatedPerson(previous, created, relations))}
          onBulkHide={(ids) => setPayload((previous) => ({ ...previous, persons: previous.persons.map((p) => ids.includes(p.id) ? { ...p, hidden: true } : p) }))}
        />
      </div>
    </main>
  );
}
