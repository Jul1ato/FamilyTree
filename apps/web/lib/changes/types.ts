// The shape every change_log reader works with.
//
// It used to live in ChangesList.tsx, which is a "use client" module —
// fine while the feed was the only reader, but the weekly digest renders
// the same rows on a cron with no browser anywhere in sight. A type in a
// client module can only be imported as a type; sharing it properly means
// it lives here, where both graphs can reach it.

/** One row of list_tree_changes (0047) / list_tree_changes_for_digest (0049). */
export interface ChangeRow {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  /**
   * Caller-relative — "You" instead of the actor's name. The digest RPC
   * has no caller, so background renders leave this false and every
   * sentence stays third-person.
   */
  is_self: boolean;
  entity_type:
    | "person"
    | "relation"
    | "life_event"
    | "medical_condition"
    | "medical_document"
    | "photo"
    | "tree";
  entity_id: string | null;
  person_id: string | null;
  person_name: string | null;
  related_person_id: string | null;
  related_person_name: string | null;
  entity_label: string | null;
  action: "insert" | "update" | "delete" | "import";
  /**
   * The diff — but not one shape.
   *
   * Trigger-written rows hold `{"nickname": {"o": "", "n": "Jantje"}}`,
   * or `{"notes": {"changed": true}}` where the value must never be
   * stored. An import summary written by trees/import/actions.ts holds
   * `{"persons": 1300, "relations": 2400}` instead. Declaring the first
   * shape and casting for the second only moves the lie; readers narrow
   * from `unknown` (readableDiff, revertibleKeys) and get a real answer
   * for whichever shape turns up.
   */
  changes: Record<string, unknown> | null;
  is_sensitive: boolean;
  created_at: string;
}
