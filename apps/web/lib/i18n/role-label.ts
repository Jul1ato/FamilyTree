import type { TranslationKey } from "@/lib/i18n/translations";

type TFn = (key: TranslationKey) => string;

/** Localized label for a tree membership / invite role. */
export function treeRoleLabel(t: TFn, role: string | null | undefined): string {
  switch (role) {
    case "owner":
      return t("roleOwner");
    case "admin":
      return t("roleAdmin");
    case "editor":
      return t("roleEditor");
    case "viewer":
      return t("roleViewer");
    default:
      return t("roleViewer");
  }
}
