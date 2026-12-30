import { describe, expect, test } from "vitest";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { reportText } from "../reportText";

function compile(src: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: "file:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: src,
        version: 1,
        languageId: "sparkdown",
      } as any,
    ],
  });
  const result = compiler.compile({
    textDocument: { uri: "file:///main.sd" },
  });
  const docs: any = (compiler as any).documents;
  const tree = String(
    printTree(docs.tree("file:///main.sd"), docs.get("file:///main.sd")),
  );
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const ds of Object.values(result.program.diagnostics ?? {})) {
    for (const d of ds as any[]) {
      const m = reportText(d ?? {});
      if (d?.severity === 1 || d?.severity == null) errors.push(m);
      else if (d?.severity === 2) warnings.push(m);
    }
  }
  return { tree, errors, warnings, program: result.program };
}

describe("front matter vs luau comment context", () => {
  test("`---` opens front matter, not a `---` doc comment", () => {
    const { tree, warnings } = compile(
      `---\ntitle: My Title\ncredit: Written by\nauthor: Someone\n---\n\n\n\nscene start\n  Hi.\n  done\nend\n`,
    );
    expect(tree).toContain("FrontMatter");
    expect(tree).toContain("FrontMatterFieldKeyword");
    expect(tree).not.toContain("LuauDocLineComment");
    expect(warnings.filter((w) => /unresolved-name .*"type":"character"/.test(w))).toEqual([]);
  });

  test("`--` in prose / dialogue is an em-dash, not a comment", () => {
    const { tree } = compile(
      `\n\nscene start\n  He turned -- slowly -- and left.\n  BUNNY:\n    Wait --\n  done\nend\n`,
    );
    expect(tree).not.toContain("LuauLineComment");
    expect(tree).not.toContain("LuauCommentMark");
  });

  test("an action line that STARTS with `--` is an em-dash, not a comment", () => {
    const { tree } = compile(
      `\n\nscene start\n  -- He closes the app.   Pockets the smartphone. --\n  done\nend\n`,
    );
    expect(tree).not.toContain("LuauLineComment");
    expect(tree).not.toContain("LuauCommentMark");
    expect(tree).not.toContain("LuauDocLineComment");
  });

  test("a `--`-led line inside a sparkdown `if` block is still prose", () => {
    const { tree } = compile(
      `\n\nscene start\n  if true then\n    -- Reaches toward it --\n  end\n  done\nend\n`,
    );
    expect(tree).not.toContain("LuauLineComment");
    expect(tree).not.toContain("LuauCommentMark");
  });

  test("`--` comment still works inside a function body", () => {
    const { tree } = compile(
      `function greet()\n  local x = 5 -- a real comment\n  return x\nend\n`,
    );
    expect(tree).toContain("LuauLineComment");
  });

  test("a whole-line `--` comment still works inside a function body", () => {
    const { tree } = compile(
      `function greet()\n  -- a standalone comment line\n  local x = 5\n  return x\nend\n`,
    );
    expect(tree).toContain("LuauLineComment");
  });
});

describe("typed OOP define registers in the struct registry", () => {
  test("`define X as character` resolves a dialogue cue by name", () => {
    const { warnings, program } = compile(
      `define character.raffles {\n  name = "RAFFLES"\n}\n\n\n\nscene start\n  RAFFLES:\n    Hello.\n  done\nend\n`,
    );
    expect(warnings.filter((w) => /unresolved-name .*"type":"character"/.test(w))).toEqual([]);
    expect(program.context?.["character"]?.["raffles"]).toMatchObject({
      $type: "character",
      $name: "raffles",
      name: "RAFFLES",
    });
  });
});
