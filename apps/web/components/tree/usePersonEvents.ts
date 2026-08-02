"use client";

import { useCallback, useEffect, useState } from "react";
import type { LifeEventRow } from "@/app/t/[treeId]/tree/[personId]/actions";

// Shape returned by GET /api/persons/[id]/events — mirrors the object
// emitted by get_person_events. After migration 0025 the RPC also
// returns updatedAt + the raw date strings + place_id so the edit form
// can round-trip cleanly; 0045 added the three relation* fields. Older
// fields are tolerated as nullable for back-compat with deployments
// that haven't applied a migration yet.
export interface DrawerLifeEvent {
  id: string;
  personId?: string | null;
  kind: string;
  eventDate: string | null;
  eventDateRaw?: string | null;
  eventDateEnd?: string | null;
  eventDateEndRaw?: string | null;
  placeId?: string | null;
  placeName: string | null;
  placeText: string | null;
  area?: string | null;
  houseNumber?: string | null;
  profession: string | null;
  residence: string | null;
  specification?: string | null;
  ageAtEvent: number | null;
  isPrimary?: boolean | null;
  info: string | null;
  // Set (migration 0045) when the event hangs off a relation rather than
  // off the person — a divorce, church wedding, banns, or marriage
  // witness. Those are shown read-only on the timeline: they belong to
  // the couple, and are edited through the relation editor.
  relationId?: string | null;
  relationOtherPersonId?: string | null;
  relationOtherPersonName?: string | null;
  // Always present after 0025; left optional so a stale fetch from a
  // pre-0025 deployment doesn't blow up the type. The form falls back
  // to "" which makes any update fail the compare-and-set with a
  // graceful conflict message — preferable to a runtime crash.
  updatedAt?: string;
}

// Sort key used by the RPC: event_date asc nulls last, then source_id.
// We mirror that here so an optimistic insert/update lands at the same
// position the RPC would have returned.
export function compareEvents(a: DrawerLifeEvent, b: DrawerLifeEvent): number {
  const ad = a.eventDate;
  const bd = b.eventDate;
  if (ad === bd) return 0;
  if (ad === null) return 1;
  if (bd === null) return -1;
  return ad < bd ? -1 : 1;
}

// Convert a server-shaped LifeEventRow into the drawer's view shape.
// They are nearly identical — kept as a separate fn so changes to the
// wire shape stay localized. A row written through the life-event
// actions is always person-linked, so the relation fields stay null.
export function rowToDrawerEvent(row: LifeEventRow): DrawerLifeEvent {
  return {
    id: row.id,
    personId: row.personId,
    kind: row.kind,
    eventDate: row.eventDate,
    eventDateRaw: row.eventDateRaw,
    eventDateEnd: row.eventDateEnd,
    eventDateEndRaw: row.eventDateEndRaw,
    placeId: row.placeId,
    placeName: row.placeName,
    placeText: row.placeText,
    area: row.area,
    houseNumber: row.houseNumber,
    profession: row.profession,
    residence: row.residence,
    specification: row.specification,
    ageAtEvent: row.ageAtEvent,
    isPrimary: row.isPrimary,
    info: row.info,
    relationId: null,
    relationOtherPersonId: null,
    relationOtherPersonName: null,
    updatedAt: row.updatedAt,
  };
}

export interface PersonEvents {
  events: DrawerLifeEvent[];
  loading: boolean;
  // The person id the current `events` array belongs to, or null before
  // the first successful load. Consumers must not act on `events` until
  // this matches the person they're rendering — otherwise a save fired
  // during the initial fetch would read an empty list as "no burial on
  // record" and delete one that exists.
  loadedFor: string | null;
  refetch: () => Promise<void>;
  applySaved: (row: LifeEventRow, replacingId: string | null) => void;
  applyDeleted: (id: string) => void;
}

// One fetch of the life-events timeline per drawer open, shared by the
// Life events section and the Death section's burial/cremation fields
// (which are backed by a life_events row rather than a person column).
// Hoisted into PersonDrawer so toggling read ↔ edit doesn't refetch.
export function usePersonEvents(personId: string | null): PersonEvents {
  const [events, setEvents] = useState<DrawerLifeEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    if (!personId) return;
    try {
      const res = await fetch(`/api/persons/${personId}/events`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = (await res.json()) as { events: DrawerLifeEvent[] };
      setEvents(body.events ?? []);
      setLoadedFor(personId);
    } catch {
      // Swallow — silent refetch.
    }
  }, [personId]);

  useEffect(() => {
    if (!personId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setEvents([]);
      setLoadedFor(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadedFor(null);
    (async () => {
      try {
        const res = await fetch(`/api/persons/${personId}/events`, { cache: "no-store" });
        if (cancelled || !res.ok) return;
        const body = (await res.json()) as { events: DrawerLifeEvent[] };
        if (cancelled) return;
        setEvents(body.events ?? []);
        setLoadedFor(personId);
      } catch {
        // Silent — the timeline just won't render. The drawer is still
        // usable.
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [personId]);

  const applySaved = useCallback((row: LifeEventRow, replacingId: string | null) => {
    setEvents((prev) => {
      const next = prev.filter((x) => x.id !== row.id && x.id !== replacingId);
      next.push(rowToDrawerEvent(row));
      next.sort(compareEvents);
      return next;
    });
  }, []);

  const applyDeleted = useCallback((id: string) => {
    setEvents((prev) => prev.filter((x) => x.id !== id));
  }, []);

  return { events, loading, loadedFor, refetch, applySaved, applyDeleted };
}

// The burial / cremation row backing the Death section. A person can in
// principle have several (reburial, ashes moved); we take the earliest,
// which is the same row the timeline lists first.
export function primaryBurialEvent(
  events: DrawerLifeEvent[]
): DrawerLifeEvent | null {
  for (const e of events) {
    if (e.relationId) continue;
    if (e.kind === "burial" || e.kind === "cremation") return e;
  }
  return null;
}

// Manner-of-death rows (Haza SOORT 13-23: verongelukt, verdronken, jong
// overleden, …). The specific manner lives in `specification`.
export function deathCircumstances(events: DrawerLifeEvent[]): DrawerLifeEvent[] {
  return events.filter((e) => e.kind === "death_circumstance" && !e.relationId);
}
