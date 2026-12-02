import { describe, expect, it } from "vitest";
import type { Edit } from "../incremental/incremental";
import { editingSession, scriptProject } from "./packedProgramHarness";

const SOURCE = `---
title: Shift
---

store hp = 100
const LIMIT = 3
define hero as character with
  name = "Hero"
end

scene start
  First line.
  Second line.
end


`;

const insertAt = (anchor: string, insert: string): Edit => {
  const at = SOURCE.indexOf(anchor);
  return { from: at, to: at, insert };
};

const replace = (text: string, insert: string): Edit => {
  const at = SOURCE.indexOf(text);
  return { from: at, to: at + text.length, insert };
};

const declarationLines = (text: string, changes?: readonly Edit[]) => {
  const project = scriptProject("shift", [["main.sd", text]]);
  const editing = editingSession(project);
  const cold = editing.compile();
  const root = changes ? editing.edit(changes) : cold;
  return root?.declarations(project.mainUri)?.arrays.lineStarts;
};

const edited = (changes: readonly Edit[]): string =>
  [...changes]
    .sort((a, b) => b.from - a.from)
    .reduce((text, change) => text.slice(0, change.from) + change.insert + text.slice(change.to), SOURCE);

describe("an incremental compile places declarations at their lines after a line changes outside every changed block (I-3114)", () => {
  it("shifts the declarations a front matter line moves while a scene line is also edited", () => {
    const changes = [
      insertAt("---\n\n", "author: Someone\n"),
      replace("Second line.", "Second line, changed."),
    ];
    const incremental = declarationLines(SOURCE, changes);
    expect(incremental).toBeDefined();
    expect(Array.from(incremental!)).toEqual(Array.from(declarationLines(edited(changes))!));
  });

  it("shifts the declarations a front matter line moves when a blank line taken away below leaves the line count unchanged", () => {
    const changes = [
      insertAt("---\n\n", "author: Someone\n"),
      { from: SOURCE.length - 1, to: SOURCE.length, insert: "" },
    ];
    const incremental = declarationLines(SOURCE, changes);
    expect(incremental).toBeDefined();
    expect(Array.from(incremental!)).toEqual(Array.from(declarationLines(edited(changes))!));
  });
});
