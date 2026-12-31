import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { SparkdownWorkspace } from "../../src/workspace/classes/SparkdownWorkspace";
import { materializeMorphChannel, morphRefsForStruct, prepareMorphChannelBase, type ChangeShare } from "../../src/morph/channel";
import { isCoded, isReport, reportText, reported } from "../reportText";

const MAIN = "file:///proj/main.sd";
const asset = (path: string): File => ({
  uri: `file:///proj/assets/${path}`,
  type: "image",
  name: path.split("/").at(-1)!.split(".")[0]!,
  ext: SparkdownWorkspace.prototype.getFileExtension(`file:///proj/assets/${path}`),
  src: `/local/assets/${path}`,
});

const BOX = [
  "box/40 rim.dialogue default.png",
  "box/40 rim.action.png",
  "box/30 header.off default.png",
  "box/30 header.on.png",
  "box/20 badge/10 header.off.png",
];

const context = (() => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text: "", languageId: "sparkdown", version: 1 }, ...BOX.map(asset)] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!.context as any;
})();

const look = (...attributes: string[]) => ({ $type: "filteredimage", $name: "box", image: { $type: "layeredimage", $name: "box" }, attributes });

const change = (keyframes: Record<string, unknown>[]) => ({ method: "match", keyframes, timing: { trigger: "change" } });
const RIM_IN = change([
  { offset: 0, rim: { state: "dialogue" } },
  { offset: 1, rim: { state: "action" } },
]);
const LIFT = change([{ offset: 1, header: { state: "on" } }]);

const refsOf = (morphs: Record<string, Record<string, unknown>>, shared: ChangeShare[] = []) => {
  const { channel } = materializeMorphChannel(prepareMorphChannelBase(new Map(Object.entries(morphs)), context), context);
  return morphRefsForStruct(context, channel, look("rim.action", "header.on"), undefined, { struct: look("rim.dialogue", "header.off") }, (found) =>
    shared.push(...found),
  );
};

const played = (morphs: Record<string, Record<string, unknown>>, shared: ChangeShare[] = []) =>
  refsOf(morphs, shared)
    .flatMap((ref) => ref.morphs)
    .sort();

describe("choosing a change morph for each changed group (#3063)", () => {
  test("a morph with no keyframes moves the rim alone, since the `badge` folder draws `header.off` with no `header.on`", () => {
    expect(context.layeredimage?.box).toBeDefined();
    expect(refsOf({ any: change([]) }).map((ref) => [ref.morphs, ref.groups])).toEqual([[["any"], ["rim"]]]);
  });

  test("a morph is judged on the group it would move, so the rim plays though no morph can pair the header", () => {
    expect(played({ rim_in: RIM_IN, lift: LIFT })).toEqual(["rim_in"]);
  });

  test("the compiler says which group a change morph cannot move there, not that the morph does not apply", () => {
    const text = `define morph.both {
  method = "match"
  keyframes {
    (from) { rim { state = "dialogue" } }
    (to) {
      rim { state = "action" }
      header { state = "on" }
    }
  }
  timing {
    trigger = "change"
  }
}
`;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }, ...BOX.map(asset)] as never,
    });
    const program = compiler.compile({ textDocument: { uri: MAIN } }).program!;
    const messages = (program.diagnostics?.[MAIN] ?? []).map((d) => reportText(d));
    expect(messages.some((message) => isReport(message, "look-without-change-morph-state", { group: "header", morph: "both" }))).toBe(true);
    expect(messages.filter((message) => isCoded(message, "image-without-morph-group", "image-without-morph-state", "look-without-morph-state", "look-without-morph-states"))).toEqual([]);
  });

  test("a folder that cannot pair a group is reported for that group whether or not the morph also names a group drawn only elsewhere", () => {
    const messages = (extraGroup: boolean) => {
      const text = `define morph.shift {
  method = "match"
  keyframes {
    (from) { rim { state = "dialogue" } }
    (to) {
      rim { state = "action" }
${extraGroup ? '      header { state = "on" }\n' : ""}    }
  }
  timing {
    trigger = "change"
  }
}
`;
      const paths = ["box/40 rim.dialogue default.png", "box/40 rim.action.png", "box/20 badge/10 rim.dialogue.png", "other/40 header.on.png"];
      const compiler = new SparkdownCompiler();
      compiler.configure({
        files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }, ...paths.map(asset)] as never,
      });
      const program = compiler.compile({ textDocument: { uri: MAIN } }).program!;
      return (program.diagnostics?.[MAIN] ?? []).map((d) => reportText(d));
    };
    const badFolder = reported("look-without-change-morph-state", { look: "box", image: "box", group: "rim" });
    expect(messages(false)).toEqual(expect.arrayContaining([badFolder]));
    expect(messages(true)).toEqual(expect.arrayContaining([badFolder]));
  });

  test("two equally specific morphs for one group report it and leave it to cut", () => {
    const shared: ChangeShare[] = [];
    expect(played({ rim_in: RIM_IN, rim_twin: RIM_IN }, shared)).toEqual([]);
    expect(shared).toEqual([{ morphs: ["rim_in", "rim_twin"], groups: ["rim"] }]);
  });
});
