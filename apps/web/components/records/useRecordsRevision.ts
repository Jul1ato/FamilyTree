"use client";
import { useEffect, useState } from "react";
export function useRecordsRevision(treeId: string) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent<{ treeId: string }>).detail?.treeId === treeId) setRevision(n => n + 1);
    };
    window.addEventListener("records-changed", refresh);
    return () => window.removeEventListener("records-changed", refresh);
  }, [treeId]);
  return revision;
}
