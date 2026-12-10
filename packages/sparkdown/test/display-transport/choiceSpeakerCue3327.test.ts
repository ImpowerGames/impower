import { describe, expect, test } from "vitest";
import { continueShowedSomething } from "../runtime/runtimeTestHarness";
import { testCompiler, testStory } from "../engineUnderTest";
import { ObjectValue, StringValue } from "../../src/runtime/Value";
import { writtenText } from "../../src/display/displayStyle";

interface Played {
  menus: string[][];
  shown: { text: string; tags: string[]; tables: Record<string, unknown>[] }[];
}

function compile(source: string) {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({
    textDocument: { uri: "inmemory:///main.sd" },
  });
  if (!result.program.chunks) {
    throw new Error("choice cue fixture failed to compile");
  }
  return testStory(result.program.chunks);
}

const tableOf = (t: ObjectValue): Record<string, unknown> =>
  Object.fromEntries(
    [...(t.value?.entries() ?? [])]
      .filter(([k]) => k !== "parts")
      .map(([k, v]) => [
        k,
        v instanceof ObjectValue
          ? [...(v.value?.values() ?? [])].map((e) => (e as { value?: unknown }).value)
          : v instanceof StringValue
            ? writtenText(v.value ?? "")
            : (v as { value?: unknown }).value,
      ]),
  );

function play(source: string, picks: number[] = []): Played {
  const story = compile(source);
  const errors: string[] = [];
  story.onError = (m) => errors.push(m);
  const played: Played = { menus: [], shown: [] };
  for (let guard = 0; guard < 50; guard++) {
    if (story.canContinue) {
      const text = story.Continue() ?? "";
      if (!continueShowedSomething(story)) continue;
      const tables = story.currentDisplayInstructions.map(tableOf);
      if (tables.length === 0) continue;
      played.shown.push({ text, tags: [...(story.currentTags ?? [])], tables });
    } else if (story.currentChoices.length > 0) {
      played.menus.push(story.currentChoices.map((choice) => choice.text));
      story.ChooseChoiceIndex(picks[played.menus.length - 1] ?? 0);
    } else {
      break;
    }
  }
  expect(errors).toEqual([]);
  return played;
}

const chooseScript = (options: string[], after = "Done.") =>
  `scene start\n  choose\n${options.map((o) => `    ${o}\n`).join("")}  end\n  ${after}\n  done\nend\n`;

const dialogueTable = (line: string): Record<string, unknown> => {
  const { shown } = play(`scene start\n  ${line}\n  done\nend\n`);
  expect(shown).toHaveLength(1);
  return shown[0]!.tables[0]!;
};

describe("a choice option that starts with a speaker cue (I-3327)", () => {
  test("the menu omits the cue and the picked option echoes as that speaker's dialogue line with its variant", () => {
    const { menus, shown } = play(
      chooseScript(["* BUNNY [send]: Pick the lock", "* [Say nothing]"]),
    );
    expect(menus).toEqual([["Pick the lock", "Say nothing"]]);
    expect(shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY [send]", text: "Pick the lock" },
    ]);
    expect(shown[0]!.tables[0]).toEqual(dialogueTable("BUNNY [send]: Pick the lock"));
    expect(shown[0]!.text).toBe("Pick the lock\n");
  });

  test("a cue without a variant names the speaker alone", () => {
    const { menus, shown } = play(chooseScript(["* BUNNY: Pick the lock"]));
    expect(menus).toEqual([["Pick the lock"]]);
    expect(shown[0]!.tables).toEqual([dialogueTable("BUNNY: Pick the lock")]);
  });

  test("a cue's parenthetical is part of the speaker, as on a dialogue line", () => {
    const { menus, shown } = play(chooseScript(["* BUNNY (O.S.) [send]: Pick the lock"]));
    expect(menus).toEqual([["Pick the lock"]]);
    expect(shown[0]!.tables).toEqual([dialogueTable("BUNNY (O.S.) [send]: Pick the lock")]);
  });

  test("an option with a cue and a tag between its words echoes through the ordered call with the same speaker", () => {
    const cued = play(chooseScript(["* BUNNY [send]: Pick # quiet[ it] the lock # done"]));
    const plain = play(chooseScript(["* Pick # quiet[ it] the lock # done"]));
    expect(cued.menus).toEqual(plain.menus);
    expect(cued.shown[0]!.text).toBe(plain.shown[0]!.text);
    expect(cued.shown[0]!.tags).toEqual(["quiet", "done"]);
    expect(cued.shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY [send]", ...plain.shown[0]!.tables[0]! },
    ]);
    expect(Object.keys(plain.shown[0]!.tables[0]!)).toEqual(["text", "tags"]);
  });

  test("an option with a cue and a tag after its words echoes with the same speaker", () => {
    const cued = play(chooseScript(["* BUNNY [send]: Pick the lock # quiet"]));
    const plain = play(chooseScript(["* Pick the lock # quiet"]));
    expect(cued.menus).toEqual([["Pick the lock"]]);
    expect(cued.shown[0]!.tags).toEqual(["quiet"]);
    expect(cued.shown[0]!.text).toBe(plain.shown[0]!.text);
    expect(cued.shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY [send]", ...plain.shown[0]!.tables[0]! },
    ]);
    expect(String(cued.shown[0]!.tables[0]!["text"]).trim()).toBe("Pick the lock");
  });

  test("bracket suppression applies to the text after the cue", () => {
    const cued = play(chooseScript(["* BUNNY [send]: [Wait] Let's just wait for help."]));
    const plain = play(chooseScript(["* [Wait] Let's just wait for help."]));
    expect(cued.menus).toEqual([["Wait"]]);
    expect(plain.menus).toEqual([["Wait"]]);
    const echo = plain.shown[0]!.tables[0]!["text"] as string;
    expect(echo.trim()).toBe("Let's just wait for help.");
    expect(cued.shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY [send]", text: echo },
    ]);
    expect(cued.shown[0]!.text).toBe(plain.shown[0]!.text);
  });

  test("brackets inside a cued option's text follow the rules of the same text without a cue", () => {
    const cued = play(chooseScript(["* BUNNY: Hello[ there]!"]));
    const plain = play(chooseScript(["* Hello[ there]!"]));
    expect(cued.menus).toEqual(plain.menus);
    expect(cued.menus).toEqual([["Hello there"]]);
    expect(cued.shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY", text: "Hello!" },
    ]);
    expect(plain.shown[0]!.tables).toEqual([{ text: "Hello!" }]);
  });

  test("a fully suppressed option echoes nothing, with or without a cue", () => {
    for (const option of ["* [Say nothing]", "* BUNNY [send]: [Say nothing]"]) {
      const { menus, shown } = play(chooseScript([option]));
      expect(menus).toEqual([["Say nothing"]]);
      expect(shown.map((s) => s.tables)).toEqual([[{ target: "action", text: "Done." }]]);
    }
  });

  test("an option whose text holds a colon followed by a space reads that colon as a cue's, as a display line does", () => {
    const { menus, shown } = play(chooseScript(["* Note: the door is open"]));
    expect(menus).toEqual([["the door is open"]]);
    expect(shown[0]!.tables).toEqual([dialogueTable("Note: the door is open")]);
  });

  test("an escaped colon keeps the option's text whole and its echo narration", () => {
    const { menus, shown } = play(chooseScript(["* Note\\: the door is open"]));
    expect(menus).toEqual([["Note: the door is open"]]);
    expect(shown[0]!.text).toBe("Note: the door is open\n");
    expect(shown[0]!.tables).toHaveLength(1);
    expect(Object.keys(shown[0]!.tables[0]!)).toEqual(["text"]);
  });

  test("a colon with no space after it reads no cue", () => {
    const { menus, shown } = play(chooseScript(["* Meet at 10:30"]));
    expect(menus).toEqual([["Meet at 10:30"]]);
    expect(shown[0]!.tables).toEqual([{ text: "Meet at 10:30" }]);
  });

  test("a bracket after a condition opens the option's suppressed text, not a cue", () => {
    const { menus, shown } = play(chooseScript(["* if true [Wait]: Hello"]));
    expect(menus).toEqual([["Wait"]]);
    expect(Object.keys(shown[0]!.tables[0]!)).toEqual(["text"]);
  });

  test("an arrow at the start of an option's text is the option's divert, not a cue", () => {
    const { menus, shown } = play(
      `scene start\n  choose\n    * -> next : later\n  end\nend\n\nscene next\n  Next.\n  done\nend\n`,
    );
    expect(menus).toEqual([]);
    expect(shown.map((s) => s.tables)).toEqual([[{ target: "action", text: "Next." }]]);
  });

  test("options without a cue echo as narration", () => {
    const { menus, shown } = play(
      chooseScript(["* Pick the lock", "* [Wait] Let's wait."]),
      [1],
    );
    expect(menus).toEqual([["Pick the lock", "Wait"]]);
    expect(shown[0]!.text).toBe("Let's wait.\n");
    expect(Object.keys(shown[0]!.tables[0]!)).toEqual(["text"]);
  });

  test("a label and a condition come before the cue", () => {
    const { menus, shown } = play(
      chooseScript(["* (lock) if true BUNNY [send]: Pick the lock"]),
    );
    expect(menus).toEqual([["Pick the lock"]]);
    expect(shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY [send]", text: "Pick the lock" },
    ]);
  });
});
