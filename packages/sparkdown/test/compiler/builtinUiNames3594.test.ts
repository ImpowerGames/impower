import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";
import { parseSource } from "./grammarSnapshot";
import { tokenize } from "./vscodeGrammarSnapshot";

const BUILTIN_SCOPE = "keyword.other.component.builtin.name.sd";

function collectBuiltinComponentNames(source: string): string[] {
  const tree = parseSource(source);
  const found: string[] = [];
  tree.iterate({
    enter(node) {
      if (node.name === "BuiltinComponentName") {
        found.push(source.slice(node.from, node.to));
      }
    },
  });
  return found;
}

async function collectVscodeBuiltinTokens(source: string): Promise<string[]> {
  const lines = await tokenize(source);
  const found: string[] = [];
  for (const line of lines) {
    for (const tok of line.tokens) {
      if (tok.scopes.includes(BUILTIN_SCOPE)) {
        found.push(tok.text);
      }
    }
  }
  return found;
}

describe("builtin UI element, color, framing, easing and animation names", () => {
  test("tokenizes renamed builtin UI elements in both TextMate engines", async () => {
    const source = [
      "layout roster {",
      "  foldout \"More\" {",
      "    orderedlist {",
      "      item \"First\"",
      "    }",
      "    table {",
      "      tablehead { tablerow { head \"Name\" } }",
      "      tablebody { tablerow { cell \"Mia\" } }",
      "      tablefoot { tablerow { cell \"1\" } }",
      "    }",
      "  }",
      "}",
      "",
    ].join("\n");

    const lezerNames = collectBuiltinComponentNames(source);
    const vscodeNames = await collectVscodeBuiltinTokens(source);

    for (const name of ["foldout", "orderedlist", "tablehead", "tablebody", "tablefoot", "tablerow"]) {
      expect(lezerNames).toContain(name);
      expect(vscodeNames).toContain(name);
    }
  });

  test("does not tokenize old underscored UI element names as builtins", async () => {
    const legacyList = ["ordered", "list"].join("_");
    const legacyHead = ["table", "header"].join("_");
    const legacyBody = ["table", "body"].join("_");
    const legacyFoot = ["table", "footer"].join("_");
    const legacyRow = ["table", "row"].join("_");
    const source = [
      "layout legacy {",
      `  ${legacyList} { item "First" }`,
      "  table {",
      `    ${legacyHead} { ${legacyRow} { head "Name" } }`,
      `    ${legacyBody} { ${legacyRow} { cell "Mia" } }`,
      `    ${legacyFoot} { ${legacyRow} { cell "1" } }`,
      "  }",
      "}",
      "",
    ].join("\n");

    const lezerNames = collectBuiltinComponentNames(source);
    const vscodeNames = await collectVscodeBuiltinTokens(source);

    for (const oldName of [legacyList, legacyHead, legacyBody, legacyFoot, legacyRow]) {
      expect(lezerNames).not.toContain(oldName);
      expect(vscodeNames).not.toContain(oldName);
    }
  });

  test("compiles renamed colors, easings, framings, animations and styles from builtins.sd", () => {
    const { program } = compileScript(
      [
        "define style.panel {",
        "  text_color = \"sky40\"",
        "  background_color = \"var(__theme_color_sky40)\"",
        "  border_color = \"slate80\"",
        "  animation = \"progresssweep 1s inoutcubic\"",
        "}",
        "layout main {",
        "  foldout \"More\" {",
        "    block.panel \"Hello\"",
        "  }",
        "}",
        "",
      ].join("\n"),
    );

    expect(program.context?.["color"]?.["sky40"]).toBeDefined();
    expect(program.context?.["color"]?.["slate80"]).toBeDefined();
    expect(program.context?.["color"]?.["neutral100"]).toBeDefined();
    expect(program.context?.["color"]?.["sky_40"]).toBeUndefined();
    expect(program.context?.["color"]?.["neutral_100"]).toBeUndefined();

    expect(program.context?.["ease"]?.["insine"]).toBeDefined();
    expect(program.context?.["ease"]?.["inoutcubic"]).toBeDefined();
    expect(program.context?.["ease"]?.["in_sine"]).toBeUndefined();
    expect(program.context?.["ease"]?.["in_out_cubic"]).toBeUndefined();

    expect(program.context?.["framing"]?.["topleft"]).toBeDefined();
    expect(program.context?.["framing"]?.["bottomright"]).toBeDefined();
    expect(program.context?.["framing"]?.["top_left"]).toBeUndefined();
    expect(program.context?.["framing"]?.["bottom_right"]).toBeUndefined();

    expect(program.context?.["animation"]?.["progresssweep"]).toBeDefined();
    expect(program.context?.["animation"]?.["tooltipin"]).toBeDefined();
    expect(program.context?.["animation"]?.["caretin"]).toBeDefined();
    expect(program.context?.["animation"]?.["dotpulse"]).toBeDefined();
    expect(program.context?.["animation"]?.["progress_indeterminate"]).toBeUndefined();
    expect(program.context?.["animation"]?.["tooltip_slide"]).toBeUndefined();
    expect(program.context?.["animation"]?.["tooltip_caret_slide"]).toBeUndefined();
    expect(program.context?.["animation"]?.["chat_dot_pulse"]).toBeUndefined();

    for (const styleName of [
      "orderedlist",
      "tablehead",
      "tablebody",
      "tablefoot",
      "tablerow",
      "foldoutlabel",
      "fileinput",
      "overflowauto",
      "progressfill",
    ]) {
      expect(program.context?.["style"]?.[styleName]).toBeDefined();
    }

    const legacyFoldoutLabel = ["foldout", "label"].join("_");
    const validLayer = compileScript(
      [
        "layout main {",
        '  foldout "More" {}',
        "}",
        "scene start",
        "  [[animate foldoutlabel with fadein]]",
        "end",
        "",
      ].join("\n"),
    );
    const validMessages = Object.values(validLayer.program.diagnostics ?? {})
      .flat()
      .map((d: any) => (typeof d.message === "string" ? d.message : (d.message?.value ?? "")));
    expect(validMessages.filter((m) => m.includes("foldoutlabel"))).toEqual([]);

    const invalidLayer = compileScript(
      [
        "layout main {",
        '  foldout "More" {}',
        "}",
        "scene start",
        `  [[animate ${legacyFoldoutLabel} with fadein]]`,
        "end",
        "",
      ].join("\n"),
    );
    const invalidMessages = Object.values(invalidLayer.program.diagnostics ?? {})
      .flat()
      .map((d: any) => (typeof d.message === "string" ? d.message : (d.message?.value ?? "")));
    expect(invalidMessages.some((m) => m.includes(legacyFoldoutLabel))).toBe(true);
  });
});
