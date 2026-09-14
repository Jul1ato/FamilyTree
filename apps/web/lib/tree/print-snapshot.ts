import "server-only";
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchPrintPayload } from "./fetch";
import { buildIndexes } from "./indexes";
import { buildPrintModel, type BuildPrintModelOpts } from "./print-model";
import { scopePrintPayload, type PrintChart } from "./print-options";

/** Cache the print projection/layout across presentation-only option changes. */
export async function loadPrintSnapshot(
  db: SupabaseClient,
  treeId: string,
  chart: PrintChart | "current",
  options: BuildPrintModelOpts,
) {
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) throw new Error("unauthorized");
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data: r, error } = await db.rpc("get_tree_read_revision", {
      p_tree_id: treeId,
    });
    if (error || !r) throw new Error("revision_unavailable");
    const { style: _style, ...geometry } = options;
    try {
      const result = await unstable_cache(
        async () => {
          const payload = await fetchPrintPayload(db, treeId);
          const indexes = buildIndexes(
            chart === "current"
              ? payload
              : scopePrintPayload(
                  payload,
                  options.focusedId,
                  chart,
                  options.gensUp ?? 6,
                  options.gensDown ?? 6,
                ),
          );
          const model = buildPrintModel(indexes, {
            ...geometry,
            mode: chart === "current" ? options.mode : "everyone",
          });
          const { data: after, error: changed } = await db.rpc(
            "get_tree_read_revision",
            { p_tree_id: treeId },
          );
          if (changed || after?.graph !== r.graph || after?.scope !== r.scope)
            throw new Error("snapshot_changed");
          return {
            model,
            persons: payload.persons
              .map((p) => ({ id: p.id, name: p.name }))
              .sort((a, b) => a.name.localeCompare(b.name)),
          };
        },
        [
          "print-layout-v2",
          user.id,
          treeId,
          r.scope,
          r.graph,
          chart,
          JSON.stringify(geometry),
        ],
        { revalidate: 30 },
      )();
      return {
        ...result,
        model:
          result.model.kind === "ok"
            ? { ...result.model, style: options.style }
            : result.model,
      };
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.message !== "snapshot_changed" ||
        attempt === 1
      )
        throw error;
    }
  }
  throw new Error("snapshot_changed");
}
