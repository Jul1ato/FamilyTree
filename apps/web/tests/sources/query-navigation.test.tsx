// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { navigateSourceQuery } from "@/components/sources/SourceQueryLink";

afterEach(()=>{vi.restoreAllMocks();window.history.replaceState(null,"","/");});

it("updates only the current source route's query through native history",()=>{
 window.history.replaceState(null,"","/t/tree/sources?kind=documents");
 const push=vi.spyOn(window.history,"pushState");
 expect(navigateSourceQuery("/t/tree/sources?kind=documents&page=2")).toBe(true);
 expect(window.location.search).toBe("?kind=documents&page=2");
 expect(push).toHaveBeenCalledTimes(1);
 // Detail/relative navigation must still run the normal route loader.
 expect(navigateSourceQuery("/t/tree/sources/source")).toBe(false);
 expect(navigateSourceQuery("/t/another/sources?page=2")).toBe(false);
 expect(navigateSourceQuery("https://example.com/t/tree/sources?page=2")).toBe(false);
 expect(navigateSourceQuery(window.location.href)).toBe(false);
 expect(push).toHaveBeenCalledTimes(1);
});
