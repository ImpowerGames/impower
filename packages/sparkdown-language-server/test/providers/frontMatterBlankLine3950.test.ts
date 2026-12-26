// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { compileProject, complete } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const program = compileProject("---\ntitle: Foo\n---\n");

const labelsAt = (source: string) => complete(source, { program }).labels;

const FILLS = ["title: ", "title:   ", "title:", "title: Foo", "title: -- why", "title:\n  Foo"];

describe("field names on a blank front matter line (I-3950)", () => {
  it.each(FILLS)("offers the unused fields after %j", (field) => {
    const labels = labelsAt(`---\n${field}\n@0\n---\n`);
    expect(labels).toEqual(expect.arrayContaining(["credit", "author", "typecheck"]));
    expect(labels).not.toContain("title");
  });

  it.each(FILLS)("leaves out a later field too after %j", (field) => {
    const labels = labelsAt(`---\n${field}\n@0\n\nauthor: B\n---\n`);
    expect(labels).toContain("credit");
    expect(labels).not.toContain("title");
    expect(labels).not.toContain("author");
  });

  it.each(FILLS)("offers the unused fields at the end of an open front matter after %j", (field) => {
    const labels = labelsAt(`---\n${field}\n@0`);
    expect(labels).toContain("credit");
    expect(labels).not.toContain("title");
  });

  it("offers the unused fields after an empty typecheck field", () => {
    const labels = labelsAt("---\ntypecheck: \n@0\n---\n");
    expect(labels).toContain("title");
    expect(labels).not.toContain("typecheck");
  });

  it.each([
    ["on an indented line under the field", "---\ntitle: \n  @0\n---\n"],
    ["before the closing dashes", "---\ntitle: \n@0---\n"],
    ["after the front matter", "---\ntitle: \n---\n@0\n"],
  ])("offers no field %s", (_, source) => {
    expect(labelsAt(source)).not.toContain("credit");
  });
});
