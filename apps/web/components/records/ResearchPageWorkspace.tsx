"use client";

import type { ComponentProps } from "react";
import { useSearchParams } from "next/navigation";
import { researchView } from "@/lib/records/research/navigation";
import { RecordsWorkspace } from "./RecordsWorkspace";

/** Keep the workspace mounted while URL-only section changes render immediately. */
export function ResearchPageWorkspace(props: ComponentProps<typeof RecordsWorkspace>) {
  const params = useSearchParams();
  const view = researchView(params.get("section") ?? (params.has("hintId") ? "records" : undefined));
  return <RecordsWorkspace {...props} view={view} />;
}
