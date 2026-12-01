import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { describe, expect, it } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
import { getCodeActions } from "../../src/utils/providers/getCodeActions";
import { complete } from "./completionHarness";

const program = {
  context: {
    image: { hero: { $type: "image", $name: "hero" } },
    layout: { inventory: { $type: "layout", $name: "inventory" } },
    transition: { fade: { $type: "transition", $name: "fade" } },
    animation: { shake: { $type: "animation", $name: "shake" } },
  },
} as any;

const labels = (source: string) => complete(source.replace("|", "@0"), { program }).labels;

describe("completions after `with` list animations only (I-2887)", () => {
  it.each([
    "[[show portrait hero with |]]",
    "[[hide portrait with |]]",
    "[[hero with |]]",
    "[[animate portrait with |]]",
    "[[open inventory with |]]",
    "[[show portrait hero using fade with |]]",
  ])("%s", (source) => {
    const offered = labels(source);
    expect(offered).toContain("shake");
    expect(offered).not.toContain("fade");
  });

  it("`[[clear inventory |]]` does not offer `with`, which `clear` would not play", () => {
    expect(labels("[[clear inventory |]]")).not.toContain("with");
    expect(labels("[[open inventory |]]")).toContain("with");
  });

  it.each(["[[play intro with |]]", "[[load chapter2 with |]]", "[[clear inventory with |]]"])(
    "%s, which plays no `with`, offers no animation or transition",
    (source) => {
      const offered = labels(source);
      expect(offered).not.toContain("shake");
      expect(offered).not.toContain("fade");
    },
  );
});

const MAIN = "file://proj/main.sd";

const compile = (main: string): SparkProgram => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: main, version: 1, languageId: "sparkdown" }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const kindErrors = (text: string) =>
  (compile(text).diagnostics?.[MAIN] ?? []).filter((d) =>
    (typeof d.message === "string" ? d.message : d.message.value).includes("is a transition: write"),
  );

const scene = (line: string) => `scene start\n  ${line}\n  Hello.\nend\n`;

describe("the quick fix on a transition after `with` rewrites the word to `using` (I-2887)", () => {
  it("rewrites `with fade` to `using fade` and the error is gone", () => {
    const text = scene("[[show portrait hero with fade over 2s with shake]]");
    const diagnostics = kindErrors(text);
    expect(diagnostics).toHaveLength(1);
    const document = TextDocument.create(MAIN, "sparkdown", 1, text);
    const actions = getCodeActions(document, diagnostics);
    expect(actions.map((action) => action.title)).toEqual(["Write `using fade`"]);
    const fixed = TextDocument.applyEdits(document, actions[0]!.edit!.changes![MAIN]!);
    expect(fixed).toBe(scene("[[show portrait hero using fade over 2s with shake]]"));
    expect(kindErrors(fixed)).toEqual([]);
    expect((compile(fixed).diagnostics?.[MAIN] ?? []).filter((d) => d.range.start.line === 1 && d.severity === 1)).toEqual([]);
  });

  it.each(["[[animate backdrop with fade]]", "[[clear inventory with fade]]"])(
    "offers no rewrite to `using` on `%s`, which takes no `using`",
    (line) => {
      const text = scene(line);
      const diagnostics = (compile(text).diagnostics?.[MAIN] ?? []).filter((d) =>
        (typeof d.message === "string" ? d.message : d.message.value).startsWith("`fade` is a transition"),
      );
      expect(diagnostics).toHaveLength(1);
      expect(getCodeActions(TextDocument.create(MAIN, "sparkdown", 1, text), diagnostics)).toEqual([]);
    },
  );

  it("offers nothing once `with` before the name has been edited to another clause word", () => {
    const diagnostics = kindErrors(scene("[[show portrait hero with fade]]"));
    expect(diagnostics).toHaveLength(1);
    const edited = TextDocument.create(MAIN, "sparkdown", 2, scene("[[show portrait hero ease fade]]"));
    expect(getCodeActions(edited, diagnostics)).toEqual([]);
  });

  it("offers no rewrite that would make a second `using` on a line that has one", () => {
    const text = scene("[[show portrait hero using fade with screenfade]]");
    const errors = (compile(text).diagnostics?.[MAIN] ?? []).filter((d) => d.range.start.line === 1 && d.severity === 1);
    expect(errors.map((d) => (typeof d.message === "string" ? d.message : d.message.value))).toEqual([
      "`screenfade` is a transition, and this line already has `using fade`: keep one transition, after `using`",
    ]);
    expect(getCodeActions(TextDocument.create(MAIN, "sparkdown", 1, text), errors)).toEqual([]);
  });

  it.each([
    ["[[show portrait hero with fade using]]", "`fade` is a transition"],
    ["[[clear inventory using shake]]", "`shake` is an animation"],
  ])("offers no rewrite on `%s`, where it would make a clause the line refuses", (line, start) => {
    const text = scene(line);
    const diagnostics = (compile(text).diagnostics?.[MAIN] ?? []).filter((d) => d.range.start.line === 1);
    const document = TextDocument.create(MAIN, "sparkdown", 1, text);
    expect(getCodeActions(document, diagnostics).map((action) => action.title).filter((title) => title.startsWith("Write"))).toEqual([]);
    const messages = diagnostics.map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    expect(messages.filter((message) => message.startsWith(start) && message.includes(": write"))).toEqual([]);
  });

  it("after one of two rewrites, the other transition is told the line already has its `using`", () => {
    const text = scene("[[show portrait hero with fade with screenfade]]");
    const diagnostics = kindErrors(text);
    expect(diagnostics).toHaveLength(2);
    const document = TextDocument.create(MAIN, "sparkdown", 1, text);
    const fixed = TextDocument.applyEdits(document, getCodeActions(document, diagnostics)[0]!.edit!.changes![MAIN]!);
    expect(fixed).toBe(scene("[[show portrait hero using fade with screenfade]]"));
    expect(kindErrors(fixed)).toEqual([]);
  });
});
