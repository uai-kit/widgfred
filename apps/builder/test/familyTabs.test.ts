import { FAMILIES, familySize } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { THUMB_BOX, thumbScale } from "../src/editor/FamilyTabs.tsx";

describe("Add a size thumbnails", () => {
  it("scale every size with one factor so all of them fit the fixed thumbnail box", () => {
    const s = thumbScale();
    for (const f of FAMILIES) {
      const { width, height } = familySize(f);
      expect(Math.round(width * s)).toBeLessThanOrEqual(THUMB_BOX);
      expect(Math.round(height * s)).toBeLessThanOrEqual(THUMB_BOX);
    }
  });
  it("keeps each shape's proportions", () => {
    const s = thumbScale();
    const { width, height } = familySize("systemLarge");
    expect(Math.abs((width * s) / (height * s) - width / height)).toBeLessThan(0.02);
  });
});
