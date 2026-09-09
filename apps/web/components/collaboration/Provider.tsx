"use client";
import { createContext, useContext } from "react";
import { useLocale } from "@/lib/i18n/context";
import { collaborationLabels } from "@/lib/collaboration/labels";
export const CollaborationContext = createContext(false);
export function CollaborationProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  return (
    <CollaborationContext.Provider value={enabled}>
      {children}
    </CollaborationContext.Provider>
  );
}
export function useCollaboration() {
  return useContext(CollaborationContext);
}
export function useCollaborationLabels() {
  return collaborationLabels(useLocale().locale);
}
