/** Limits shared by the display translator and its authenticated API. */
export const CONTENT_BATCH_CHARS = 12_000;
export const CONTENT_BATCH_ITEMS = 40;

export function contentBatches(texts: string[]): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [], size = 0;
  for (const text of [...new Set(texts.filter((text) => text.trim()))]) {
    if (text.length > CONTENT_BATCH_CHARS) throw new Error("Text is too long to translate");
    if (batch.length && (size + text.length > CONTENT_BATCH_CHARS || batch.length >= CONTENT_BATCH_ITEMS)) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(text);
    size += text.length;
  }
  if (batch.length) batches.push(batch);
  return batches;
}
