/** PT409 is an application conflict. Keep legacy 40001 support during rollout. */
export function isRecordsConflict(error: { code?: string } | null): boolean {
  return error?.code === "PT409" || error?.code === "40001";
}
