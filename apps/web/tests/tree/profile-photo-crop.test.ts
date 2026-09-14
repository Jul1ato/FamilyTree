import { describe, expect, it } from "vitest";
import { cropSourceRect } from "@/components/tree/ProfilePhotoDialogs";

describe("profile photo crop geometry", () => {
  it("centers a landscape photo in the square crop", () => {
    expect(cropSourceRect(1200, 800, 400, 1, { x: 0, y: 0 })).toEqual({
      x: 200,
      y: 0,
      size: 800,
    });
  });

  it("maps zoom and dragging back to source-image coordinates", () => {
    expect(cropSourceRect(1200, 800, 400, 2, { x: 100, y: -50 })).toEqual({
      x: 300,
      y: 250,
      size: 400,
    });
  });
});
