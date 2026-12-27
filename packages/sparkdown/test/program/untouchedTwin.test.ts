import { describe, expect, it } from "vitest";
import { posAt, surface } from "./incrementalOracleHarness";
import { MAIN_URI, programCompiler, rootChunks } from "./programHarness";
import {
  programStatements,
  type TextEdit,
  uniqueKeys,
  untouchedChunks,
} from "./programStatements";

const DO = "scene A\ndo\n  x = 1\nend\n\nend\ndo\n  x = 1\nend\n";

const LABEL =
  "scene start\n  branch side\n  end\nend\nscene FLOW_1\n  Chained .. chain|one|two|thre\n  -> FLOW_1.side ->\n  -> FLOW_1.side ->\n  branch after(k)\n    label mid\n  end\nend\nscene FLOW_2\n  Chained .. chain|one|two|three .. here.\n  branch forked(n, ...)\n  end\n  branch onward\n  end\n  branch after\n    label mid\n  end\nend\n";

const compiled = (text: string) => {
  const c = programCompiler({ [MAIN_URI]: text });
  const { program } = c.compile();
  return { c, program };
};

const treeAndSurface = ({ c, program }: ReturnType<typeof compiled>) => ({
  tree: c.compiler.documents.tree(MAIN_URI)!.toString(),
  ...surface(program),
});

const apply = (text: string, { offset, end, insert }: TextEdit) =>
  text.slice(0, offset) + insert + text.slice(end);

const emittedAgain = (
  { c }: ReturnType<typeof compiled>,
  edit: TextEdit,
  keysBefore: ReadonlyMap<string, number>,
  old: ReadonlySet<Int32Array>,
) => {
  const again = new Set(
    untouchedChunks(c.compiler, edit, keysBefore).filter((chunk) => !old.has(chunk)),
  );
  return programStatements(c.compiler)
    .filter((s) => again.has(s.chunk))
    .map((s) => s.from);
};

describe("an untouched statement with a twin", () => {
  it.each([
    ["do block", DO, { offset: 19, end: 20, insert: "" }],
    ["label", LABEL, { offset: 80, end: 101, insert: "e .." }],
  ])("is not reported as emitted again when only its twin had a chunk: %s", (_, before, edit) => {
    const { c } = compiled(before);
    const keysBefore = uniqueKeys(programStatements(c.compiler));
    const old = new Set(rootChunks(c.compiler.chunkStore!.current!));
    c.compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version: 2 },
      contentChanges: [
        {
          range: { start: posAt(before, edit.offset), end: posAt(before, edit.end) },
          text: edit.insert,
        },
      ],
    });
    const incremental = { c, program: c.compile().program };
    expect(treeAndSurface(incremental)).toEqual(treeAndSurface(compiled(apply(before, edit))));
    expect(emittedAgain(incremental, edit, keysBefore, old)).toEqual([]);
  });

  it.each([
    ["below an edit that adds text", DO, { offset: 0, end: 0, insert: "\n\n" }],
    ["below an edit that deletes text", `\n\n${DO}`, { offset: 0, end: 2, insert: "" }],
    ["above the edit", DO, { offset: DO.length, end: DO.length, insert: "\nPlain line.\n" }],
  ])("is reported when a compile that keeps no chunks emits it again %s", (_, before, edit) => {
    const { c } = compiled(before);
    const statements = programStatements(c.compiler);
    const first = before.indexOf("do\n");
    const second = before.lastIndexOf("do\n");
    expect(statements.some((s) => s.from === first)).toBe(true);
    expect(statements.some((s) => s.from === second)).toBe(false);
    const old = new Set(rootChunks(c.compiler.chunkStore!.current!));
    const after = apply(before, edit);
    expect(emittedAgain(compiled(after), edit, uniqueKeys(statements), old)).toContain(
      after.indexOf("do\n"),
    );
  });
});
