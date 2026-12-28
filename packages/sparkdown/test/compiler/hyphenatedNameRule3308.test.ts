import type { SyntaxNode } from "@lezer/common";
import { describe, expect, test } from "vitest";
import GRAMMAR from "../../language/sparkdown.language-grammar.json";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import {
  AUTHORED_NAME_NODES,
  HYPHENATED_NAME,
  OTHER_NAME_NODES,
} from "../../src/compiler/validators/syntax/hyphenatedNames";
import { parseSource } from "./grammarSnapshot";

const URI = "file:///main.sd";
const REPOSITORY = (GRAMMAR as unknown as { repository: Record<string, { tag?: string; node?: string }> }).repository;

function hyphenErrors(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: `${text}\nscene start\nend\n`, version: 1, languageId: "sparkdown" }],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = text.split("\n");
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => (typeof d.message === "string" ? d.message : (d.message as any).value) === HYPHENATED_NAME)
    .map((d) => lines[d.range.start.line]!.slice(d.range.start.character, d.range.end.character));
}

function nodesNamed(text: string, name: string): SyntaxNode[] {
  const found: SyntaxNode[] = [];
  parseSource(text).iterate({
    enter: (ref) => {
      if (ref.name === name) found.push(ref.node);
    },
  });
  return found;
}

const textOf = (text: string, node: SyntaxNode) => text.slice(node.from, node.to);

const OTHER = Object.values(OTHER_NAME_NODES).flat() as string[];
const AUTHORED = Object.keys(AUTHORED_NAME_NODES);

const POSITIONS: Record<string, [string, string]> = {
  SimpleSelectorFunction: ["define style.s {\n  (@screen-size(sm)) { opacity = 1 }\n}", "screen-size"],
  AssignedBracedStyleAttribute: ["define style.s {\n  (#my-prop={1}) { opacity = 1 }\n}", "my-prop"],
  AssignedQuotedStyleAttribute: ['define style.s {\n  (#my-prop="a") { opacity = 1 }\n}', "my-prop"],
  AssignedUnquotedStyleAttribute: ["define style.s {\n  (#my-prop=1) { opacity = 1 }\n}", "my-prop"],
  UnassignedStyleAttribute: ["define style.s {\n  (#my-prop) { opacity = 1 }\n}", "my-prop"],
  AssignedBracedSelectorAttribute: ["define style.s {\n  (@my-state={1}) { opacity = 1 }\n}", "my-state"],
  AssignedQuotedSelectorAttribute: ['define style.s {\n  (@my-state="a") { opacity = 1 }\n}', "my-state"],
  AssignedUnquotedSelectorAttribute: ["define style.s {\n  (@my-state=big) { opacity = 1 }\n}", "my-state"],
  UnassignedSelectorAttribute: ["define style.s {\n  (@my-state) { opacity = 1 }\n}", "my-state"],
  LuauHyphenatedKeyAssignment: ['define character.hero {\n  my-name = "H"\n}', "my-name"],
  LuauConfigHyphenatedKeyAssignment: ['define style.card {\n  text-color = "white"\n}', "text-color"],
  LuauDefineBlockAssignment: ["define character.hero {\n  my-block {\n    hp = 1\n  }\n}", "my-block"],
  LuauConfigDefineBlockAssignment: ["define style.card {\n  my-block {\n    opacity = 1\n  }\n}", "my-block"],
  LuauSparkleElement: ["layout hud {\n  my-box {}\n}", "my-box"],
  LuauSparkleSlotElement: ["component card {\n  slot my-slot\n}", "my-slot"],
  LuauSparkleFillElement: ["layout hud {\n  card {\n    fill my-fill { text }\n  }\n}", "my-fill"],
  LuauSparkleSlotListEntry: ["layout hud {\n  slot { my-page }\n}", "my-page"],
  LuauSparkleElementClass: ["layout hud {\n  column .my-class {}\n}", "my-class"],
  LuauSparklePropAttribute: ["layout hud {\n  column #child-gap=16 {}\n}", "child-gap"],
  LuauSparklePropParenAttribute: ["layout hud {\n  column #child-gap=calc(16px) {}\n}", "child-gap"],
  LuauSparklePropClosureAttribute: ["layout hud {\n  column #child-gap={\n    16\n  } {}\n}", "child-gap"],
  LuauSparkleEventAttribute: ["layout hud {\n  button @on-click=go {}\n}", "on-click"],
  LuauSparkleEventParenAttribute: ["layout hud {\n  button @on-click=go() {}\n}", "on-click"],
  LuauSparkleEventClosureAttribute: ["layout hud {\n  button @on-click={\n    go()\n  } {}\n}", "on-click"],
};

const KINDS: Record<string, [template: string, plain: string, hyphen: string]> = {
  LuauSparkleHyphenatedName: ["layout hud {\n  column #NAME=16 {}\n}", "child-gap", "child-gap"],
  StyleAttributeName: ["layout hud {\n  column #NAME=16 {}\n}", "child_gap", "child-gap"],
  EventAttributeName: ["layout hud {\n  button @NAME=go {}\n}", "on_click", "on-click"],
  SelectorStateName: ["define style.s {\n  (@NAME) { opacity = 1 }\n}", "my_state", "my-state"],
  LuauSparkleClassName: ["layout hud {\n  column .NAME {}\n}", "my_class", "my-class"],
  LuauSparkleElementName: ["layout hud {\n  NAME {}\n}", "my_box", "my-box"],
  LuauSparkleEntryElementName: ["layout hud {\n  NAME {}\n}", "cast", "cast-list"],
  LuauSparkleSlotName: ["component card {\n  slot NAME\n}", "my_slot", "my-slot"],
  LuauSparkleSlotLayoutName: ["layout hud {\n  slot { NAME }\n}", "my_page", "my-page"],
  CustomComponentName: ["define style.s {\n  (> NAME) { opacity = 1 }\n}", "my_el", "my-el"],
  BuiltinComponentName: ["define style.s {\n  (> NAME) { opacity = 1 }\n}", "text", "-text"],
  SelectorHyphenatedName: ["define style.s {\n  (> NAME) { opacity = 1 }\n}", "-my_el", "-my_el"],
};

describe("one rule reports a hyphen in every authored name (I-3308)", () => {
  test("every name the grammar tags is routed to the rule or named as another kind of name", () => {
    const tagged = Object.entries(REPOSITORY)
      .filter(([, rule]) => /name/i.test(rule.tag ?? ""))
      .map(([name]) => name);
    expect(tagged.filter((name) => !AUTHORED.includes(name) && !OTHER.includes(name))).toEqual([]);
    expect(AUTHORED.filter((name) => OTHER.includes(name))).toEqual([]);
    expect([...AUTHORED, ...OTHER].filter((name) => !(name in REPOSITORY))).toEqual([]);
  });

  test("every rule that reads a hyphen-joined name whole has a case below", () => {
    const readers = Object.entries(REPOSITORY)
      .filter(([, rule]) => JSON.stringify(rule).includes('"#LuauSparkleHyphenatedName"'))
      .map(([name]) => name);
    expect(readers.sort()).toEqual(Object.keys(POSITIONS).sort());
  });

  for (const [rule, [script, name]] of Object.entries(POSITIONS)) {
    test(`\`${name}\` read whole by ${rule} is one error`, () => {
      const node = REPOSITORY[rule]?.node ?? rule;
      const read = nodesNamed(script, "LuauSparkleHyphenatedName").filter((found) => {
        if (textOf(script, found) !== name) return false;
        for (let parent = found.parent; parent; parent = parent.parent) {
          if (parent.name === node || parent.name.startsWith(`${node}_`)) return true;
        }
        return false;
      });
      expect(read).toHaveLength(1);
      expect(hyphenErrors(script)).toEqual([name]);
    });
  }

  test("every routed name kind has a case below", () => {
    expect(Object.keys(KINDS).sort()).toEqual([...AUTHORED].sort());
  });

  for (const [kind, [template, plain, hyphen]] of Object.entries(KINDS)) {
    test(`${kind}: \`${plain}\` is read as it, and \`${hyphen}\` there is one error`, () => {
      const plainScript = template.replace("NAME", plain);
      expect(nodesNamed(plainScript, kind).map((node) => textOf(plainScript, node))).toContain(plain);
      if (plain !== hyphen) expect(hyphenErrors(plainScript)).toEqual([]);
      expect(hyphenErrors(template.replace("NAME", hyphen))).toEqual([hyphen]);
    });
  }

  for (const [label, script, expected] of [
    ["style default element", "define style {\n  (> my-el) { opacity = 1 }\n}", ["my-el"]],
    ["style default builtin prefix", "define style {\n  (> -text) { opacity = 1 }\n}", ["-text"]],
    ["style default prop", "define style {\n  (#child-gap=16) { opacity = 1 }\n}", ["child-gap"]],
    ["style default state", "define style {\n  (@my-state) { opacity = 1 }\n}", ["my-state"]],
    ["animation default prop", "define animation {\n  (#my-prop=1) { opacity = 1 }\n}", ["my-prop"]],
    ["style raw CSS pseudo-classes", "define style.s {\n  (> button:first-child) { opacity = 1 }\n  (:not(my-el)) { opacity = 1 }\n  (::part(my-part)) { opacity = 1 }\n}", []],
    ["non-config define paren key", "define character.hero {\n  (my-key) { hp = 1 }\n  (#my-prop=1) { hp = 1 }\n}", []],
    ["component and layout bodies", "component card {\n  column #child-gap=16 .my-cls @on-click=go {\n    my-box {}\n  }\n}\nlayout hud {\n  column #row-gap=8 {\n    other-box {}\n  }\n}", ["child-gap", "my-cls", "on-click", "my-box", "row-gap", "other-box"]],
  ] as [string, string, string[]][]) {
    test(`default defines, raw CSS and tree bodies: ${label}`, () => {
      expect(hyphenErrors(script)).toEqual(expected);
    });
  }

  test("dotless default config define validates selector states, unclosed selector parens, colors, and semantic refs", () => {
    const compileMessages = (text: string) => {
      const compiler = new SparkdownCompiler();
      compiler.configure({
        files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: `${text}\nscene start\nend\n`, version: 1, languageId: "sparkdown" }],
      } as any);
      const program = compiler.compile({ textDocument: { uri: URI } }).program;
      return (program.diagnostics?.[URI] ?? []).map((d) => (typeof d.message === "string" ? d.message : (d.message as any).value));
    };
    const dotlessBadState = compileMessages("override style {\n  (@bad_state) { opacity = 1 }\n}");
    expect(dotlessBadState).toEqual(compileMessages("override style.card {\n  (@bad_state) { opacity = 1 }\n}"));
    expect(dotlessBadState.join("\n")).toContain("is not a known state");
    const dotlessShowingPos = compileMessages("override style {\n  (> text @showing(a)) { opacity = 1 }\n}");
    expect(dotlessShowingPos).toEqual(compileMessages("override style.card {\n  (> text @showing(a)) { opacity = 1 }\n}"));
    expect(dotlessShowingPos.length).toBeGreaterThan(0);
    const dotlessThemeHint = compileMessages("override style {\n  (@theme(sepia)) { opacity = 1 }\n}").join("\n");
    expect(dotlessThemeHint).toContain('(@theme(dark)) { text_color = "slate90" }');
    expect(compileMessages('override style {\n  (@theme(dark ")) { opacity = 1 }\n}')).toContain(
      "Missing ')' to close the selector's parameter list",
    );

    const colorText = 'override style {\n  text_color = "white"\n}\n';
    const colorDocs = new SparkdownDocumentRegistry(["colors"]);
    colorDocs.set({ textDocument: { uri: URI, text: colorText, languageId: "sparkdown", version: 1 } });
    const colorSpans: string[] = [];
    const colorIter = colorDocs.annotations(URI).colors.iter();
    while (colorIter.value) {
      colorSpans.push(colorText.slice(colorIter.from, colorIter.to));
      colorIter.next();
    }
    expect(colorSpans).toContain("white");

    const refText = "override style {\n  text_color = color.white\n}\n";
    const refDocs = new SparkdownDocumentRegistry(["semantics"]);
    refDocs.set({ textDocument: { uri: URI, text: refText, languageId: "sparkdown", version: 1 } });
    const refTokens: [string, string | undefined][] = [];
    const semIter = refDocs.annotations(URI).semantics.iter();
    while (semIter.value) {
      refTokens.push([refText.slice(semIter.from, semIter.to), semIter.value.type.tokenType]);
      semIter.next();
    }
    expect(refTokens).toContainEqual(["color", "type"]);
    expect(refTokens).toContainEqual(["white", "variable"]);
  });
});
