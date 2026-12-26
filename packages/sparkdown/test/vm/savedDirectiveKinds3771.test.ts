import { describe, expect, test } from "vitest";
import { plainText, savedStoryText, type StoryPart } from "../../src/display/storyParts";
import { JsonSerialisation } from "../../src/ts-vm/JsonSerialisation";
import { PartMark, partsOf } from "../../src/ts-vm/PartsValue";
import { runToStop, script, vmOf } from "./storyVmHarness";

const LAYOUT = ["layout hud {", '  text "HUD"', "}"];
const QUOTE = `${String.fromCharCode(92)}"`;
const kind = (name: string) => `kind${QUOTE}:${QUOTE}${name}${QUOTE}`;

const savedAsView = (source: string) => {
  const { vm } = vmOf(source);
  vm.start({ kind: "flow", name: "main" });
  runToStop(vm, {}, ["beat", "choices"]);
  const save = vm.toSave("");
  if (!save.ok) throw new Error("The story wrote no save.");
  expect(save.save).toContain(kind("layout"));
  const older = save.save.replaceAll(kind("layout"), kind("view"));
  const { vm: loaded } = vmOf(source);
  return { loaded, result: loaded.loadSave(older) };
};

describe("a save that holds a directive of a kind the VM does not know loads without it (I-3771)", () => {
  test.each([
    ["on a line of its own", ["  [[open hud]]", "  Hi.", "  Bye."]],
    ["in a line", ["  [[open hud]] Hi.", "  Bye."]],
    ["in a line the save stopped inside", ["  [[open hud]] Hi > there.", "  Bye."]],
  ])("%s", (_name, lines) => {
    const { loaded, result } = savedAsView(script(...LAYOUT, "scene main", ...lines, "end"));
    expect(result).toMatchObject({ ok: true });
    const later: string[] = [];
    for (let stop = loaded.run().stop; stop.kind === "beat"; stop = loaded.run().stop) {
      later.push(JSON.stringify(stop.beat));
    }
    expect(later.at(-1)).toContain("Bye.");
    expect(later.join("")).not.toContain('"view"');
  });

  test("in the text of a choice a thread raised before the line", () => {
    const { loaded, result } = savedAsView(
      script(
        ...LAYOUT,
        "scene main",
        "  <- offer",
        "  Hi.",
        "  choose",
        "    + Stay",
        "      Stayed.",
        "  end",
        "end",
        "",
        "scene offer",
        "  choose",
        "    + Go {@`[[open hud]]`}",
        "      Went.",
        "  end",
        "end",
      ),
    );
    expect(result).toMatchObject({ ok: true });
    const { last } = runToStop(loaded, {}, ["choices"]);
    const choices = last.stop.kind === "choices" ? last.stop.choices : [];
    expect(choices.map(({ parts }) => plainText(parts).trim())).toEqual(["Go", "Stay"]);
    expect(JSON.stringify(choices)).not.toContain('"view"');
  });

  test("in a story-text value", () => {
    const source = script(...LAYOUT, "store t = @`[[open hud]]Hi`", "scene main", "  One.", "  Two.", "end");
    const { loaded, result } = savedAsView(source);
    expect(result).toMatchObject({ ok: true });
    expect(loaded.global("t")).toEqual({ ok: true, value: [{ kind: "text", text: "Hi" }] });
  });

  test("as a mark still in the output, and keeps a mark it knows", () => {
    const mark = (name: string) =>
      JsonSerialisation.JTokenToRuntimeObject({
        "^run": JSON.stringify({ kind: "directive", directive: { kind: name, control: "open", target: "hud", assets: [], clauses: {} } }),
      })!;
    expect(partsOf([mark("view")])).toEqual([]);
    expect(mark("layout")).toBeInstanceOf(PartMark);
    expect(partsOf([mark("layout")])).toMatchObject([{ kind: "directive", directive: { kind: "layout" } }]);
  });

  test("inside another directive's text, and keeps every part it knows", () => {
    const text = (inner: unknown[]) => ({
      kind: "directive",
      directive: { kind: "text", control: "write", target: "note", assets: [], clauses: {}, text: inner },
    });
    const words: StoryPart = { kind: "text", text: "Hi" };
    const unknown = { kind: "directive", directive: { kind: "view", control: "open", target: "hud", assets: [], clauses: {} } };
    expect(savedStoryText([unknown, words, text([unknown, words])])).toEqual([words, text([words])]);
    expect(savedStoryText([{ kind: "directive", directive: { control: "open" } }])).toBeUndefined();
  });
});
