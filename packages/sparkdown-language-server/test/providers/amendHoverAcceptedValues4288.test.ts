// @vitest-environment node
import { DEFAULT_DESCRIPTION_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_DESCRIPTION_DEFINITIONS";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject } from "./completionHarness";

const URI = "file:///proj/main.sd";

const DEFINITIONS = {
  optionals: DEFAULT_OPTIONAL_DEFINITIONS,
  schemas: DEFAULT_SCHEMA_DEFINITIONS,
  descriptions: DEFAULT_DESCRIPTION_DEFINITIONS,
};

const SCENE = "scene start\n  Hello.\nend\n";

const compile = (text: string) => compileProject(`${text}\n\n${SCENE}`, [], DEFINITIONS);

const messages = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ message }) => (typeof message === "string" ? message : message.value));

const boxes = async (program: SparkProgram, targets: string[]): Promise<Map<string, string>> => {
  const headers = targets.map((target) => `override ${target} {\n}\n`);
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: URI, text: headers.join(""), version: 1, languageId: "sparkdown" } });
  const document = documents.get(URI)!;
  const found = new Map<string, string>();
  let offset = 0;
  for (const [index, target] of targets.entries()) {
    const position = document.positionAt(offset + 1);
    offset += headers[index]!.length;
    const hover = await getHover(document, documents.tree(URI), documents.annotations(URI), program, undefined, position);
    const box = /```sparkdown\n([\s\S]*?)\n```/.exec((hover?.contents as { value: string } | undefined)?.value ?? "");
    if (box) found.set(target, box[1]!);
  }
  return found;
};

const entryAt = (program: SparkProgram, target: string) => {
  const [type, name = "$default"] = target.split(".");
  return program.context![type!]![name];
};

const boxOf = async (target: string, body: string) => {
  const definition = `define ${target} {\n  ${body}\n}`;
  const program = compile(definition);
  expect(messages(program)).toEqual([]);
  const box = (await boxes(program, [target])).get(target)!;
  const again = compile(`${definition}\n\noverride ${box}`);
  return { box, again: messages(again), before: entryAt(program, target), after: entryAt(again, target) };
};

describe("the hover on an `override` header prints values a script accepts (#4288)", { timeout: 300000 }, () => {
  it("for every built-in definition and kind", async () => {
    const program = compile("");
    const targets = Object.entries(program.context!).flatMap(([type, entries]) => [
      type,
      ...Object.keys(entries).flatMap((name) => (/^\w+$/.test(name) ? [`${type}.${name}`] : [])),
    ]);
    const found = await boxes(program, targets);
    expect(found.size).toBeGreaterThan(500);
    const withoutOverflow = [...found.values()].map((box) => box.replace(/^ {2}overflow(?:_[xy])? = .*\n/gm, ""));
    for (const isKind of [false, true]) {
      const chosen = [...found.keys()].flatMap((target, index) => (target.includes(".") !== isKind ? [index] : []));
      const again = compile(chosen.map((index) => `override ${withoutOverflow[index]}`).join("\n\n"));
      expect(messages(again)).toEqual([]);
      for (const index of chosen) {
        const target = [...found.keys()][index]!;
        expect(entryAt(again, target), target).toEqual(entryAt(program, target));
      }
    }
  });

  it("with every part of the built-in chat, a restyled one included", async () => {
    const program = compile('override style.chat {\n  (>> bubble) { background_color = "teal" }\n}');
    const box = (await boxes(program, ["style.chat"])).get("style.chat");
    expect(box).toMatch(/\n {2}\[">> bubble"\] = \{.*background_color = "teal"/);
    expect(box).toContain('\n  [">> choice"] = {');
    expect(box).not.toContain("…");
  });

  it("as patterns in a built-in typewriter", async () => {
    const box = (await boxes(compile(""), ["typewriter.dialogue"])).get("typewriter.dialogue");
    expect(box).toContain("\n  voiced = @/([\\p{L}\\p{N}']+)/u\n");
  });

  it.each([
    ["texteffect.mine", 'keyframes {\n    { translate = "1.5EM", rotate = "-6deg", scale = "1.2 0.8", color = "#ff000080" }\n  }', '{ translate = "1.5em 0px", rotate = "-6deg", scale = "1.2 0.8", color = "rgba(255, 0, 0, 0.5019607843137255)" }'],
    ["texteffect.mine", 'keyframes {\n    { translate = 0, rotate = "0.5turn", scale = 1.5, opacity = 0.5, color = "red" }\n  }', '{ opacity = 0.5, translate = "0px 0px", rotate = "180deg", scale = "1.5 1.5", color = "rgba(255, 0, 0, 1)" }'],
    ["typewriter.mine", 'letter_pause = 1\n  voiced = "/a/b\\{1}/"', 'voiced = "/a/b\\{1}/"'],
    ["typewriter.mine", "letter_pause = 1\n  voiced = @/[a-z]{2,}\\/x/gi", "voiced = @/[a-z]{2,}\\/x/gi"],
    ["style.mine", 'content = "a \\{b} \\001 \\u{2028}"', 'content = "a \\{b} \\001 \\u{2028}"'],
    ["style.mine", '[":where(.a\\{b)"] = { color = "red" }', '[":where(.a\\{b)"] = { color = "red" }'],
    ["ware", "price = math.huge\n  low = -math.huge", "price = math.huge\n  low = -math.huge"],
    ["morph.mine", 'method = "match"\n  timing { trigger = "speech" }\n  keyframes {\n    (from) { mouth { state = "open" } }\n    (to) { mouth { state = "closed" } }\n  }', 'timing = { trigger = "speech", duration = 0.25, easing = "ease-out", frame_rate = 60, direction = "normal" }'],
    ["morph.mine", 'method = "match"\n  timing { trigger = "change" }\n  keyframes {\n    (from) { mouth { state = "open" } }\n    (to) { mouth { state = "closed" } }\n  }', 'keyframes = { from = { mouth = { state = "open" } }, to = { mouth = { state = "closed" } } }'],
  ])("for a `%s` a script writes with `%s`", async (target, body, line) => {
    const { box, again, before, after } = await boxOf(target, body);
    expect(box).toContain(line);
    expect(again).toEqual([]);
    expect(after).toEqual(before);
  });
});
