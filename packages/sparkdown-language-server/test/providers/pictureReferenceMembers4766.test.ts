import { expect, test, vi } from "vitest";
import { labelsAt } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const offered = (picture: string) =>
  labelsAt(`define image.mia {\n  src = "mia.svg"\n  mood = 1\n}\nstore pic = ${picture}\n\nfunction look()\n  return pic.@1\nend\n`, { at: "1" }).sort();

test("a value that holds a picture with options offers the picture's members (I-4766)", () => {
  const plain = offered("image.mia");
  expect(plain).toContain("mood");
  expect(offered("image.mia:face.sad")).toEqual(plain);
});
