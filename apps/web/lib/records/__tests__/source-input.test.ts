import { describe, expect, it } from "vitest";
import { matchesSourceSignature, SourceAttachmentSchema, sourceCitationUrl } from "../source-input";
const valid = { treeId: "cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa", personId: "cccccccc-0000-4000-8000-000000000001", operationId: "eeeeeeee-0000-4000-8000-000000000001", title: "Family assignment", citation: "Ruben, undated", locator: "pp. 8-9", assessment: "research", explanation: "Admission dates; birth date remains disputed.", url: "https://example.com/source.pdf#page=8", scanId: null };
describe("sourced update input", () => {
  it("requires an accessible source, locator and explanation", () => {
    expect(SourceAttachmentSchema.safeParse(valid).success).toBe(true);
    for (const patch of [{url:""},{locator:""},{explanation:""},{url:"javascript:alert(1)"}])
      expect(SourceAttachmentSchema.safeParse({...valid,...patch}).success).toBe(false);
  });
  it("accepts an uploaded source in place of an external link", () => {
    expect(SourceAttachmentSchema.safeParse({...valid,url:"",scanId:valid.operationId}).success).toBe(true);
  });
  it("rejects an HTML upload mislabeled as a PDF", () => {
    expect(matchesSourceSignature(new TextEncoder().encode("<html>test</html>"),"application/pdf")).toBe(false);
    expect(matchesSourceSignature(new TextEncoder().encode("%PDF-1.7\n"),"application/pdf")).toBe(true);
  });
  it("opens the PDF at the page cited for this person without breaking archive viewer fragments", () => {
    expect(sourceCitationUrl("https://example.com/original.pdf#page=4","Vindplaats: pp. 8-9")).toBe("https://example.com/original.pdf#page=8");
    expect(sourceCitationUrl("https://example.com/viewer#scan-100","p.8")).toBe("https://example.com/viewer#scan-100");
    expect(sourceCitationUrl("javascript:alert(1)","p.8")).toBeNull();
  });
});
