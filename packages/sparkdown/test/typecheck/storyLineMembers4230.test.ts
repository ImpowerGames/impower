import { describe, expect, it } from "vitest";
import { askSparkdown } from "./luauCompletions";
import { inScene, ITEM, livingSession, reports, STRICT } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";
import { coded } from "../reportText";

const LIMIT = 240_000;
const ITEM_MEMBERS = ["name", "sharpness", "tags", "timing"];

const membersAt = async (marked: string): Promise<string[] | string> => {
  const answer = await askSparkdown(marked);
  if (answer.status !== "ok") return answer.status;
  return answer.entries.filter(({ kind }) => kind === "property").map(({ name }) => name).sort();
};

const scene = (...body: string[]) => lines(ITEM, inScene("local sword = new item()", ...body));

describe("the members inside a story line's braces (I-4230)", () => {
  it.each([
    ["closed", ["The blade {sword.¦} shines."]],
    ["with a part of the name", ["The blade {sword.sh¦} shines."]],
    ["with the whole name", ["The blade {sword.sharpness¦} shines."]],
    ["at the end of the line", ["The blade {sword.¦"]],
    ["open, before another line", ["The blade {sword.¦", "Another line."]],
    ["open, before a statement", ["The blade {sword.¦", "local n = 5", "& print(n)"]],
    ["after a definition's path", ["The blade {item.sword.¦} shines."]],
    ["in a call that is open", ["The blade {tostring(sword.¦} shines."]],
    ["in a call that is closed", ["The blade {tostring(sword.¦)} shines."]],
    ["on the right of an operation", ["The blade {1 + sword.¦} shines."]],
    ["on the left of an operation", ["The blade {sword.¦ + 1} shines."]],
    ["after a sign", ["The blade {-sword.¦} shines."]],
    ["in the second braces", ["The blade {sword.sharpness}, {sword.¦} shines."]],
    ["in dialogue", ["HERO: The blade {sword.¦} shines."]],
    ["in a story `if`", ["if sword then", "  The blade {sword.¦} shines.", "end"]],
  ])("%s", async (_, body) => {
    expect(await membersAt(scene(...body))).toEqual(ITEM_MEMBERS);
  }, LIMIT);

  it("follows the local declared last above the line", async () => {
    expect(await membersAt(inScene("local a = { one = 1 }", "Text {a.¦}.", "local b = { two = 2 }"))).toEqual(["one"]);
    expect(await membersAt(inScene("local a = { inner = { two = 2 } }", "Text {a.inner.¦}."))).toEqual(["two"]);
  }, LIMIT);

  it("has none beside the braces, or for a name that nothing declares", async () => {
    expect(await membersAt(scene("The blade.¦ {sword.} shines."))).toBe("none");
    expect(await membersAt(scene("The blade {missing.¦} shines."))).toEqual([]);
  }, LIMIT);
});

describe("an unfinished member brings no message and removes none (I-4230)", () => {
  const WARNING = 'local n: number = "x"';
  const texts = (line: string) => [
    lines(STRICT, scene(line, WARNING, "& sword.sharp = 1")),
    lines(scene(WARNING, line)),
    lines("scene start(p)", `  ${line}`, "  & print(p.a.b)", "end"),
  ];

  const typed = (found: string[]) => found.filter((report) => !report.startsWith("severity")).sort();
  const ofCompiler = (name: string) => `${name}: ${coded("unresolved-variable", { name })}`;

  it.each([
    ["The blade {sword.} shines.", [[], [], [ofCompiler("sword")]]],
    ["The blade {1 + sword.} shines.", [[], [], [ofCompiler("sword")]]],
    ["The blade {missing.} shines.", [[ofCompiler("missing")], [ofCompiler("missing")], [ofCompiler("missing")]]],
    ["The blade {item.missing.} shines.", [[], [], [`item.missing: ${coded("unresolved-path", { path: "item.missing" })}`]]],
    ["The blade {p.} shines.", [[ofCompiler("p")], [ofCompiler("p")], []]],
    ["The blade {sword:} shines.", [[], [], []]],
    ["The blade {tostring(sword:())} shines.", [[], [], [ofCompiler("sword")]]],
    ["The blade {math.floor(p.)} shines.", [[ofCompiler("p")], [ofCompiler("p")], []]],
    ["The blade {tostring(sword.) .. sword.sharp} shines.", [[`sharp: ${coded("undeclared-key", { property: "sharp", table: "item" })}`], [`sharp: ${coded("undeclared-key", { property: "sharp", table: "item" })}`], [ofCompiler("sword"), `sword.sharp: ${coded("unresolved-path", { path: "sword.sharp" })}`]]],
  ])("%s", async (line, ofLine) => {
    const without = texts("The blade shines.");
    for (const [index, text] of texts(line).entries()) {
      expect(typed(await reports(text)), text).toEqual([...typed(await reports(without[index]!)), ...ofLine[index]!].sort());
    }
  }, LIMIT);

  it("leaves the parameters of a scene without other code unchecked, and lists their members", async () => {
    const text = (line: string) => lines(STRICT, "scene start(p: Nowhere, q: { x: number })", `  ${line}`, "end");
    expect(typed(await reports(text("The blade {q.} shines.")))).toEqual(typed(await reports(text("The blade shines."))));
    expect(await reports(text("The blade {q.x} shines."))).toContain("Nowhere: Unknown type 'Nowhere'");
    expect(await membersAt(text("The blade {q.¦} shines."))).toEqual(["x"]);
  }, LIMIT);

  it("says of an unclosed brace that its line is unfinished, and keeps quiet about the lines it swallows", async () => {
    const found = await reports(lines(ITEM, inScene("local sword = new item()", "The blade {sword.", "local n = 5", "& print(n)")));
    expect(found.filter((report) => /unresolved-variable|sharpness|any/.test(report))).toEqual([]);
    expect(found.length).toBeGreaterThan(0);
  }, LIMIT);

  it("leaves nothing stale while the line is typed", async () => {
    const session = livingSession({ [MAIN]: lines(STRICT, scene("The blade  shines.", 'local n: number = "x"')) });
    await session.step();
    for (const [from, to] of [["blade  ", "blade {} "], ["{}", "{sword}"], ["{sword}", "{sword.}"], ["{sword.}", "{sword.sharp}"], ["{sword.sharp}", "{sword.sharpness}"], ["{sword.sharpness}", "{sword."], ["{sword.", "{missing."], ["{missing.", ""]] as const) {
      session.edit(MAIN, from, to);
      await session.step();
    }
  }, LIMIT);
});
