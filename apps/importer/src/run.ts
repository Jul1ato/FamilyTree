#!/usr/bin/env node
import { resolve } from "node:path";
import { parseHzbFile } from "@familytree/hzb-parser";
import { loadEnv, requireEnv } from "./env.js";
import { serviceClient } from "./supabase.js";
import {
  buildRelationEndInfo,
  upsertLifeEvents,
  upsertPersons,
  upsertPlaces,
  upsertRelations,
  upsertTree,
} from "./seed.js";

loadEnv();

function parseArgs(argv: string[]): { file: string; tree: string; owner: string } {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--file") args.file = argv[++i];
    else if (a === "--tree") args.tree = argv[++i];
    else if (a === "--owner") args.owner = argv[++i];
  }
  return {
    // The sample backup holds real family data and lives outside the repo.
    // Pass --file, or set HZB_SAMPLE_PATH to your private copy.
    file:
      args.file ||
      process.env.HZB_SAMPLE_PATH ||
      resolve(process.cwd(), "Demonstratie.MDB 20260410_2033-backup.hzb"),
    tree: args.tree || "De Groot family (demo)",
    owner: args.owner || requireEnv("IMPORT_OWNER_EMAIL"),
  };
}

async function main() {
  const { file, tree, owner } = parseArgs(process.argv.slice(2));
  console.log(`hzb file: ${file}`);
  console.log(`tree:     ${tree}`);
  console.log(`owner:    ${owner}`);

  console.log("\n1) parsing .hzb");
  const t0 = Date.now();
  const result = parseHzbFile(file);
  console.log(`   parsed in ${Date.now() - t0} ms`);
  console.log(
    `   persons=${result.persons.length} relations=${result.relations.length} places=${result.places.length} events=${result.events.length}`
  );
  console.log(
    `   placeholders=${result.report.placeholders} >2-parents=${result.report.personsWithManyParents.length} relation-dupes=${result.report.duplicateRelationRows}`
  );

  const db = serviceClient();

  console.log("\n2) resolving tree + owner");
  const { treeId, ownerId } = await upsertTree(db, tree, owner);
  console.log(`   tree_id=${treeId} owner_id=${ownerId}`);

  console.log("\n3) upserting places");
  const tPlaces = Date.now();
  const placeMap = await upsertPlaces(db, treeId, result);
  console.log(`   done in ${Date.now() - tPlaces} ms — ${placeMap.size} distinct names`);

  console.log("\n4) upserting persons");
  const tPersons = Date.now();
  const personMap = await upsertPersons(db, treeId, result.persons, placeMap);
  console.log(
    `   upserted ${result.persons.length} / mapped ${personMap.size} back from DB in ${Date.now() - tPersons} ms`
  );

  console.log("\n5) upserting relations");
  const tRel = Date.now();
  const endInfo = buildRelationEndInfo(result);
  console.log(`   ${endInfo.size} relations have end evidence in the source`);
  const rel = await upsertRelations(
    db,
    treeId,
    result.relations,
    personMap,
    placeMap,
    endInfo
  );
  console.log(
    `   inserted=${rel.inserted} orphans-skipped=${rel.skipped} in ${Date.now() - tRel} ms`
  );

  console.log("\n6) upserting life events");
  const tEvt = Date.now();
  const evt = await upsertLifeEvents(db, treeId, result.events, personMap, placeMap);
  console.log(
    `   inserted=${evt.inserted} orphans-skipped=${evt.skipped} in ${Date.now() - tEvt} ms`
  );

  console.log("\n7) sanity check: counts in DB");
  const { count: personCount } = await db
    .from("persons")
    .select("*", { count: "exact", head: true })
    .eq("tree_id", treeId);
  const { count: relCount } = await db
    .from("relations")
    .select("*", { count: "exact", head: true })
    .eq("tree_id", treeId);
  const { count: evtCount } = await db
    .from("life_events")
    .select("*", { count: "exact", head: true })
    .eq("tree_id", treeId);
  console.log(`   persons in tree: ${personCount}`);
  console.log(`   relations in tree: ${relCount}`);
  console.log(`   life_events in tree: ${evtCount}`);

  console.log("\ndone.");
}

main().catch((err) => {
  console.error("IMPORT FAILED:", err?.message || err);
  if (err?.details) console.error("details:", err.details);
  process.exit(1);
});
