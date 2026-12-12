import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import type { DisplayTable } from "../corpus/CorpusStory";
import { continueShowedSomething, makeRuntimeStoryFromSource, type RecordingContext } from "../runtime/runtimeRecordingHarness";
import { cueText, shownRuns } from "../runtime/runtimeTestHarness";
import type { DisplayRun } from "../../src/display/displayRuns";
import { parseSource } from "../compiler/grammarSnapshot";

interface Played {
  menus: string[][];
  shown: { text: string; tags: string[]; tables: Record<string, unknown>[] }[];
}

const tableOf = (t: DisplayTable): Record<string, unknown> =>
  Object.fromEntries(
    [...t.value.entries()]
      .filter(([k]) => k !== "parts")
      .map(([k, { value: v }]) =>
        k === "cue"
          ? ["character", cueText(v)]
          : [
              k,
              Array.isArray(v) && v.every((item) => item !== null && typeof item === "object" && "kind" in item)
                ? shownRuns(v as unknown as DisplayRun[])
                : !Array.isArray(v) && v !== null && typeof v === "object"
                  ? Object.values(v)
                  : v,
            ],
      ),
  );

function play(context: RecordingContext, source: string, picks: number[] = []): Played {
  const { story } = makeRuntimeStoryFromSource(source, context);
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

const DEFINES = `define bunny as character with\n  name = "BUNNY"\nend\n\n`;

function diagnosticsOf(source: string, linePrefix: string) {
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
  const result = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
  const lines = source.split("\n");
  return (result.program.diagnostics?.["inmemory:///main.sd"] ?? []).map((d: any) => {
    const line = lines[d.range.start.line]!;
    const cueAt = line.startsWith(linePrefix) ? linePrefix.length : 0;
    return {
      message: typeof d.message === "string" ? d.message : d.message.value,
      severity: d.severity,
      from: d.range.start.character - cueAt,
      to: d.range.end.character - cueAt,
      text: line.slice(d.range.start.character, d.range.end.character),
    };
  });
}

const chooseScript = (options: string[], after = "Done.") =>
  `scene start\n  choose\n${options.map((o) => `    ${o}\n`).join("")}  end\n  ${after}\n  done\nend\n`;

const dialogueTable = (context: RecordingContext, line: string): Record<string, unknown> => {
  const { shown } = play(context, `scene start\n  ${line}\n  done\nend\n`);
  expect(shown).toHaveLength(1);
  return shown[0]!.tables[0]!;
};

const echoTable = (context: RecordingContext, line: string): Record<string, unknown> => ({
  ...dialogueTable(context, line),
  routes_if_shown: true,
});

describe("a choice option that starts with a speaker cue (I-3327)", () => {
  test("the menu omits the cue and the picked option echoes as that speaker's dialogue line with its variant", (context) => {
    const { menus, shown } = play(context, 
      chooseScript(["* BUNNY [send]: Pick the lock", "* [Say nothing]"]),
    );
    expect(menus).toEqual([["Pick the lock", "Say nothing"]]);
    expect(shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY [send]", routes_if_shown: true, text: "Pick the lock" },
    ]);
    expect(shown[0]!.tables[0]).toEqual(echoTable(context, "BUNNY [send]: Pick the lock"));
    expect(shown[0]!.text).toBe("Pick the lock\n");
  });

  test("a cue without a variant names the speaker alone", (context) => {
    const { menus, shown } = play(context, chooseScript(["* BUNNY: Pick the lock"]));
    expect(menus).toEqual([["Pick the lock"]]);
    expect(shown[0]!.tables).toEqual([echoTable(context, "BUNNY: Pick the lock")]);
  });

  test("a cue's parenthetical is part of the speaker, as on a dialogue line", (context) => {
    const { menus, shown } = play(context, chooseScript(["* BUNNY (O.S.) [send]: Pick the lock"]));
    expect(menus).toEqual([["Pick the lock"]]);
    expect(shown[0]!.tables).toEqual([echoTable(context, "BUNNY (O.S.) [send]: Pick the lock")]);
  });

  test("an option with a cue and a tag between its words echoes through the ordered call with the same speaker", (context) => {
    const cued = play(context, chooseScript(["* BUNNY [send]: Pick # quiet[ it] the lock # done"]));
    const plain = play(context, chooseScript(["* Pick # quiet[ it] the lock # done"]));
    expect(cued.menus).toEqual(plain.menus);
    expect(cued.shown[0]!.text).toBe(plain.shown[0]!.text);
    expect(cued.shown[0]!.tags).toEqual(["quiet", "done"]);
    expect(cued.shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY [send]", routes_if_shown: true, ...plain.shown[0]!.tables[0]! },
    ]);
    expect(Object.keys(plain.shown[0]!.tables[0]!)).toEqual(["text", "tags"]);
  });

  test("an option with a cue and a tag after its words echoes with the same speaker", (context) => {
    const cued = play(context, chooseScript(["* BUNNY [send]: Pick the lock # quiet"]));
    const plain = play(context, chooseScript(["* Pick the lock # quiet"]));
    expect(cued.menus).toEqual([["Pick the lock"]]);
    expect(cued.shown[0]!.tags).toEqual(["quiet"]);
    expect(cued.shown[0]!.text).toBe(plain.shown[0]!.text);
    expect(cued.shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY [send]", routes_if_shown: true, ...plain.shown[0]!.tables[0]! },
    ]);
    expect(String(cued.shown[0]!.tables[0]!["text"]).trim()).toBe("Pick the lock");
  });

  test("bracket suppression applies to the text after the cue", (context) => {
    const cued = play(context, chooseScript(["* BUNNY [send]: [Wait] Let's just wait for help."]));
    const plain = play(context, chooseScript(["* [Wait] Let's just wait for help."]));
    expect(cued.menus).toEqual([["Wait"]]);
    expect(plain.menus).toEqual([["Wait"]]);
    const echo = plain.shown[0]!.tables[0]!["text"] as string;
    expect(echo.trim()).toBe("Let's just wait for help.");
    expect(cued.shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY [send]", routes_if_shown: true, text: echo },
    ]);
    expect(cued.shown[0]!.text).toBe(plain.shown[0]!.text);
  });

  test("brackets inside a cued option's text follow the rules of the same text without a cue", (context) => {
    const cued = play(context, chooseScript(["* BUNNY: Hello[ there]!"]));
    const plain = play(context, chooseScript(["* Hello[ there]!"]));
    expect(cued.menus).toEqual(plain.menus);
    expect(cued.menus).toEqual([["Hello there"]]);
    expect(cued.shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY", routes_if_shown: true, text: "Hello!" },
    ]);
    expect(plain.shown[0]!.tables).toEqual([{ text: "Hello!" }]);
  });

  test("a fully suppressed option echoes nothing, with or without a cue", (context) => {
    for (const option of ["* [Say nothing]", "* BUNNY [send]: [Say nothing]"]) {
      const { menus, shown } = play(context, chooseScript([option]));
      expect(menus).toEqual([["Say nothing"]]);
      expect(shown.map((s) => s.tables)).toEqual([[{ target: "action", text: "Done." }]]);
    }
  });

  test("an option whose text holds a colon followed by a space reads that colon as a cue's, as a display line does", (context) => {
    const { menus, shown } = play(context, chooseScript(["* Note: the door is open"]));
    expect(menus).toEqual([["the door is open"]]);
    expect(shown[0]!.tables).toEqual([echoTable(context, "Note: the door is open")]);
  });

  test("an escaped colon keeps the option's text whole and its echo narration", (context) => {
    const { menus, shown } = play(context, chooseScript(["* Note\\: the door is open"]));
    expect(menus).toEqual([["Note: the door is open"]]);
    expect(shown[0]!.text).toBe("Note: the door is open\n");
    expect(shown[0]!.tables).toHaveLength(1);
    expect(Object.keys(shown[0]!.tables[0]!)).toEqual(["text"]);
  });

  test("a colon with no space after it reads no cue", (context) => {
    const { menus, shown } = play(context, chooseScript(["* Meet at 10:30"]));
    expect(menus).toEqual([["Meet at 10:30"]]);
    expect(shown[0]!.tables).toEqual([{ text: "Meet at 10:30" }]);
  });

  test("a bracket after a condition opens the option's suppressed text, not a cue", (context) => {
    const { menus, shown } = play(context, chooseScript(["* if true [Wait]: Hello"]));
    expect(menus).toEqual([["Wait"]]);
    expect(Object.keys(shown[0]!.tables[0]!)).toEqual(["text"]);
  });

  test("an arrow at the start of an option's text is the option's divert, not a cue", (context) => {
    const { menus, shown } = play(context, 
      `scene start\n  choose\n    * -> next : later\n  end\nend\n\nscene next\n  Next.\n  done\nend\n`,
    );
    expect(menus).toEqual([]);
    expect(shown.map((s) => s.tables)).toEqual([[{ target: "action", text: "Next." }]]);
  });

  test("a fully suppressed cued option that diverts leaves the next line its own speaker", (context) => {
    for (const next of ["RAFFLES: Someone will come.", "The door stays locked."]) {
      const script = (option: string) =>
        `scene start\n  choose\n    ${option}\n  end\nend\n\nscene next\n  ${next}\n  done\nend\n`;
      for (const [cuedOption, plainOption] of [
        ["* BUNNY [send]: [Say nothing] -> next", "* [Say nothing] -> next"],
        ["* BUNNY [send]: <wait=1>[Say nothing] -> next", "* <wait=1>[Say nothing] -> next"],
        ["* BUNNY [send]: /* note */ # quiet[Say nothing] -> next", "* /* note */ # quiet[Say nothing] -> next"],
        ["* BUNNY [send]: [Say nothing] # quiet -> next", "* [Say nothing] # quiet -> next"],
        ["* BUNNY [send]: [Say nothing] ((play chime)) -> next", "* [Say nothing] ((play chime)) -> next"],
        ["* BUNNY [send]: ((play chime)) [Say nothing] -> next", "* ((play chime)) [Say nothing] -> next"],
        ["* BUNNY [send]: [Say nothing] [[show bg]] -> next", "* [Say nothing] [[show bg]] -> next"],
      ]) {
        const cued = play(context, script(cuedOption!));
        const plain = play(context, script(plainOption!));
        expect(cued.menus, cuedOption).toEqual(plain.menus);
        expect(cued.shown, cuedOption).toEqual(plain.shown);
        for (const s of cued.shown) {
          for (const table of s.tables) expect(table["character"], cuedOption).not.toBe("BUNNY [send]");
        }
      }
    }
  });

  test("a cued option whose start text writes no words before its suppressed text echoes as the same option without a cue", (context) => {
    for (const [cuedOption, plainOption] of [
      ["* BUNNY [send]: <wait=1>[Say nothing]", "* <wait=1>[Say nothing]"],
      ["* BUNNY [send]: /* note */ # quiet[Say nothing]", "* /* note */ # quiet[Say nothing]"],
    ]) {
      const cued = play(context, chooseScript([cuedOption!]));
      const plain = play(context, chooseScript([plainOption!]));
      expect(cued.menus, cuedOption).toEqual(plain.menus);
      expect(cued.menus[0], cuedOption).toHaveLength(1);
      expect(cued.shown, cuedOption).toEqual(plain.shown);
    }
  });

  test("a bracket holding a comment, an arrow, a tag or an interpolation before a colon is no variant, so the option reads no cue", () => {
    const cueOf = (option: string) => {
      const source = chooseScript([option]);
      let cue: string | null = null;
      parseSource(source).iterate({
        enter: (node) => {
          if (node.name === "ChoiceCue") cue = source.slice(node.from, node.to);
        },
      });
      return cue;
    };
    for (const option of [
      "* Pick [one // todo]: check",
      "* Pick [one /* note ]: check */",
      "* Pick [one -> next]: later",
      "* Pick [one # tag]: later",
      "* Pick [one {x}]: later",
      "* Pick [<wait=1>Wait]: next",
      "* Pick [<i>Wait]: next",
      "* BUNNY [send] (quietly): Pick the lock",
      "* BUNNY [a\\]b]: Pick the lock",
    ]) {
      expect(cueOf(option), option).toBeNull();
    }
    expect(cueOf("* BUNNY [<]: Pick the lock")).toBe("BUNNY [<]: ");
    expect(cueOf("* BUNNY [>]: Pick the lock")).toBe("BUNNY [>]: ");
    expect(cueOf("* BUNNY [ < ]: Pick the lock")).toBe("BUNNY [ < ]: ");
    expect(cueOf("* BUNNY [ > ]: Pick the lock")).toBe("BUNNY [ > ]: ");
    expect(cueOf("* BUNNY [two words]: Pick the lock")).toBe("BUNNY [two words]: ");
    expect(cueOf("* BUNNY [send-1]: Pick the lock")).toBe("BUNNY [send-1]: ");
    expect(cueOf("* MARY-JANE [send]: Pick the lock")).toBe("MARY-JANE [send]: ");
  });

  test("a space before the colon reads no cue", (context) => {
    const { menus, shown } = play(context, chooseScript(["* BUNNY : Pick the lock"]));
    expect(menus).toEqual([["BUNNY : Pick the lock"]]);
    expect(shown[0]!.tables[0]).not.toHaveProperty("character");
  });

  test("an echo whose only shown text is glue or a literal directive opener is still the speaker's line", (context) => {
    for (const option of [
      "* BUNNY [send]: ..",
      "* BUNNY [send]: [Wait] ..",
      "* BUNNY [send]: ((",
      "* BUNNY [send]: [Wait] ((",
      "* BUNNY [send]: [Wait] [[",
    ]) {
      const { shown } = play(context, chooseScript([option]));
      const echo = shown[0]!.tables[0]!;
      expect(echo["target"], option).toBe("dialogue");
      expect(echo["character"], option).toBe("BUNNY [send]");
    }
  });

  test("an echo whose only other text is a carry echoes as the same option without a cue", (context) => {
    const cued = play(context, chooseScript(["* BUNNY [send]: [Say nothing] >>"]));
    const plain = play(context, chooseScript(["* [Say nothing] >>"]));
    expect(cued.menus).toEqual(plain.menus);
    expect(cued.shown).toEqual(plain.shown);
  });

  test("a colon inside a suppression bracket reads no cue", (context) => {
    const { menus, shown } = play(context, chooseScript(["* Ask about [Chapter 1: The Key] the key"]));
    expect(menus).toEqual([["Ask about Chapter 1: The Key"]]);
    expect(Object.keys(shown[0]!.tables[0]!)).toEqual(["text"]);
  });

  test("a colon inside a tag reads no cue", (context) => {
    const { menus, shown } = play(context, chooseScript(["* Pick the lock # sfx: click"]));
    expect(menus).toEqual([["Pick the lock"]]);
    expect(shown[0]!.tags).toEqual(["sfx: click"]);
    expect(shown[0]!.tables[0]).not.toHaveProperty("character");
  });

  test("a colon after a divert reads no cue, and the option still diverts", (context) => {
    const { menus, shown } = play(context, 
      `scene start\n  choose\n    * Pick the lock -> next # note: later\n  end\nend\n\nscene next\n  Next.\n  done\nend\n`,
    );
    expect(menus).toEqual([["Pick the lock"]]);
    expect(shown.map((s) => s.text.trim())).toEqual(["Pick the lock Next."]);
    for (const s of shown) {
      for (const table of s.tables) expect(table).not.toHaveProperty("character");
    }
  });

  test("a colon inside a text command reads no cue", (context) => {
    const { menus, shown } = play(context, chooseScript(["* Go <b: x> now"]));
    expect(menus).toHaveLength(1);
    expect(menus[0]![0]).toMatch(/^Go /);
    expect(shown[0]!.tables[0]).not.toHaveProperty("character");
  });

  test("options without a cue echo as narration", (context) => {
    const { menus, shown } = play(context, 
      chooseScript(["* Pick the lock", "* [Wait] Let's wait."]),
      [1],
    );
    expect(menus).toEqual([["Pick the lock", "Wait"]]);
    expect(shown[0]!.text).toBe("Let's wait.\n");
    expect(Object.keys(shown[0]!.tables[0]!)).toEqual(["text"]);
  });

  test("a cue's warnings on a choice are the ones the same cue has on a dialogue line, at the same place in the cue", () => {
    for (const cue of ["BUNNY [two words]: ", "NOBODY: ", "BUNNY (O.S.) []: ", "BUNNY [send-1]: ", "BUNNY [send/now]: "]) {
      const onChoice = diagnosticsOf(`${DEFINES}scene start\n  choose\n    * ${cue}Pick the lock\n  end\nend\n`, "    * ");
      const onDialogue = diagnosticsOf(`${DEFINES}scene start\n  ${cue}Pick the lock\nend\n`, "  ");
      expect(onChoice.length).toBeGreaterThan(0);
      expect(onChoice).toEqual(onDialogue);
    }
  });

  test("a cue missing its colon or the space after it reads as option text, with no cue warning", (context) => {
    for (const option of ["* BUNNY [send] Pick the lock", "* BUNNY [send]:Pick the lock"]) {
      const source = `${DEFINES}scene start\n  choose\n    ${option}\n  end\nend\n`;
      expect(diagnosticsOf(source, "    * ")).toEqual([]);
      const { menus, shown } = play(context, source);
      expect(menus).toEqual([["BUNNY send"]]);
      expect(shown[0]!.tables[0]).not.toHaveProperty("character");
    }
  });

  test("a cue with no text after it is an empty option", () => {
    const messages = diagnosticsOf(`${DEFINES}scene start\n  choose\n    * BUNNY [send]: \n  end\nend\n`, "    * ").map(
      (d) => d.message,
    );
    expect(messages).toEqual([
      "Choice is completely empty. Interpreting as a default fallback choice. Add a divert arrow to remove this warning: * ->",
    ]);
  });

  test("a label and a condition come before the cue", (context) => {
    const { menus, shown } = play(context, 
      chooseScript(["* (lock) if true BUNNY [send]: Pick the lock"]),
    );
    expect(menus).toEqual([["Pick the lock"]]);
    expect(shown[0]!.tables).toEqual([
      { target: "dialogue", character: "BUNNY [send]", routes_if_shown: true, text: "Pick the lock" },
    ]);
  });
});
