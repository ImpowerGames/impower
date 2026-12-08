import { createSparkdownParser } from "@impower/sparkdown/src/compiler/utils/createSparkdownParser";
import { cueVariant } from "@impower/sparkdown/src/compiler/utils/readCue";
import type { DisplayCue } from "@impower/sparkdown/src/display/displayCue";
import { writtenText } from "@impower/sparkdown/src/display/displayStyle";
import { compareEngines } from "@impower/sparkdown/test/compiler/scopeEquality";
import { beforeAll, describe, expect, test } from "vitest";
import type { Cue } from "../../src/game/modules/interpreter/classes/InterpreterModule";
import { createHarness, flushMicrotasks } from "../ui/harness/uiTestHarness";

const CHARACTERS = ["raffles", "bunny", "_x"];

const CUES: readonly (readonly [label: string, cue: string])[] = [
  ["a shown name alone", "???"],
  ["a speaker", "??? as raffles"],
  ["a speaker and a parenthetical", "??? as raffles (O.S.)"],
  ["every part", "??? as raffles (O.S.) [<]"],
  ["a speaker and a variant", "??? as bunny [>]"],
  ["a shown name with spaces and punctuation", "Mr. Smith, Jr.! as raffles"],
  ["another character's name as the shown name", "BUNNY as raffles"],
  ["the escaped `as`", "Dressed \\as santa"],
  ["the escaped `as` before a speaker", "Dressed \\as santa as bunny"],
  ["the last `as` names the speaker", "A as b as raffles"],
  ["several spaces and tabs around `as`", "???  as\traffles  (O.S.)  [<]"],
  ["a speaker that names no character", "??? as stranger"],
  ["a speaker with an underscore", "??? as _x"],
  ["a speaker with an `@` part", "??? as raffles@shy"],
  ["a keyword after `as`", "??? as end"],
  ["a number after `as`", "??? as 3d"],
  ["`as` with nothing after it", "RAFFLES as"],
  ["`as` with nothing before it", "as raffles"],
  ["uppercase `AS`", "??? AS raffles"],
  ["`as` inside a word", "Basil asraffles"],
  ["a word after the speaker", "??? as raffles today"],
  ["punctuation after the speaker", "??? as raffles."],
  ["a parenthetical touching the speaker", "??? as raffles(O.S.)"],
  ["two parentheticals", "Mia (cont'd) (O.S.)"],
  ["a variant without a parenthetical", "Mia [<]"],
  ["an empty variant", "Mia []"],
  ["a variant with spaces inside", "Mia [ > ]"],
  ["a tag after the speaker", "??? as raffles # note"],
  ["two leading directives and a variant", "[[hide portrait]] [[hide backdrop]] Mia [<]"],
  ["two leading directives, a speaker, a parenthetical and a variant", "[[hide portrait]] [[hide backdrop]] ??? as raffles (O.S.) [>]"],
  ["a bracket inside the variant", "[[hide portrait]] Mia [re[ceive]]"],
  ["a variant with no closing bracket", "[[hide portrait]] Mia [receive"],
  ["a directive after the speaker", "Mia [[hide portrait]]"],
  ["leading directives and only a parenthetical", "[[hide portrait]] [[hide backdrop]] (O.S.)"],
  ["a leading directive and only a speaker", "[[hide portrait]] as raffles"],
  ["a leading directive and only a variant", "[[hide portrait]] [<]"],
  ["a leading audio directive holding a parenthesis", "((stop music # x) y)) Mia [<]"],
  ["a bracketed name after a leading directive", "[[hide portrait]] [Mia] Smith"],
  ["a next-line character before the variant", "Mia\u0085[<]"],
  ["a byte order mark before the variant", "Mia﻿[<]"],
  ["leading directives and a line separator inside the variant", "[[hide portrait]] [[hide backdrop]] Mia [< ]"],
  ["a paragraph separator inside the variant", "Mia [> ]"],
  ["leading directives and a line separator between variant words", "[[hide portrait]] Mia [two words]"],
  ["a paragraph separator between variant words", "Mia [two words]"],
];

const ROWS = CUES.flatMap(([label, cue]) => [
  [`${label}, block`, cue, "block"] as const,
  [`${label}, inline`, cue, "inline"] as const,
]);

const DEFS = CHARACTERS.map((name) => `define ${name} as character with\nend\n`).join("\n");

const rowLines = ROWS.flatMap(([, cue, form]) => (form === "block" ? [`  ${cue}:`, "    Hello."] : [`  ${cue}: Hello.`]));

const scene = ["scene start", ...rowLines, "end", ""].join("\n");

const source = `${DEFS}\n${scene}`;

const sceneFrom = source.indexOf("scene start");

const cueLineStarts: number[] = [];
{
  let at = sceneFrom + "scene start\n".length;
  for (const [, , form] of ROWS) {
    cueLineStarts.push(at + 2);
    const lines = form === "block" ? 2 : 1;
    for (let n = 0; n < lines; n += 1) at = source.indexOf("\n", at) + 1;
  }
}

type Coloured = readonly [from: number, word: string];

const COLOURED_ROLES: Readonly<Record<string, string>> = {
  DialogueCharacterDirectives: "directives",
  DialogueCharacterName: "name",
  DialogueCharacterAsKeyword: "as",
  DialogueCharacterSpeaker: "speaker",
  DialogueCharacterParenthetical: "parenthetical",
  DialogueCharacterPositionContent: "variant",
};

const inOrder = (words: Coloured[]) => [...words].sort((a, b) => a[0] - b[0]).map(([from, word]) => `${from} ${word}`);

function grammarColouring(): string[][] {
  const tree = createSparkdownParser().parse(source);
  const rows: Coloured[][] = ROWS.map(() => []);
  tree.iterate({
    from: sceneFrom,
    enter: (node) => {
      const role = Object.hasOwn(COLOURED_ROLES, node.name) ? COLOURED_ROLES[node.name] : undefined;
      if (!role) return undefined;
      let row = cueLineStarts.length - 1;
      while (row > 0 && cueLineStarts[row]! > node.from) row -= 1;
      const raw = source.slice(node.from, node.to);
      const lead = raw.length - raw.trimStart().length;
      rows[row]!.push([node.from + lead - cueLineStarts[row]!, `${role} ${raw.trim()}`]);
      return false;
    },
  });
  return rows.map(inOrder);
}

const expectedCue = (row: readonly string[]): Cue => {
  const parts = new Map(
    row.map((entry) => {
      const [, role, ...words] = entry.split(" ");
      return [role!, words.join(" ")] as const;
    }),
  );
  const directives = parts.get("directives");
  const speaker = parts.get("speaker");
  const variant = parts.has("variant") ? cueVariant(parts.get("variant")!) : undefined;
  const cue: Cue = {
    name: parts.get("name") ?? "",
    ...(directives ? { directives } : {}),
    parenthetical: parts.get("parenthetical") ?? "",
    ...(variant ? { variant } : {}),
  };
  if (speaker && CHARACTERS.includes(speaker)) cue.character = speaker;
  return cue;
};

let grammar: string[][] = [];
const resolved: (Cue | undefined)[] = [];

beforeAll(async () => {
  grammar = grammarColouring();
  const harness = createHarness(source);
  await harness.ready;
  const interpreter = (harness.game.module as any).interpreter;
  const seen: Cue[] = [];
  const resolveCue = interpreter.resolveCue.bind(interpreter);
  interpreter.resolveCue = (table: DisplayCue) => {
    const cue: Cue = resolveCue(table);
    const { name_played, parenthetical_played, ...shown } = cue;
    const written = {
      ...shown,
      name: writtenText(name_played ?? cue.name),
      parenthetical: parenthetical_played ?? cue.parenthetical,
    };
    seen.push(cue.directives ? { ...written, directives: writtenText(cue.directives).trimEnd() } : written);
    return cue;
  };
  harness.jumpToFlow("start");
  await flushMicrotasks(10);
  for (let i = 0; i < ROWS.length; i += 1) {
    const before = seen.length;
    harness.nextBeat();
    resolved.push(seen[before]);
  }
});

describe("the engine plays the cue as the grammar splits it (#2283)", () => {
  test.each(ROWS.map(([label, cue], i) => [label, cue, i] as const))(
    "the engine resolves the cue the compiler hands it as the grammar splits it, %s: `%s:`",
    (_label, _cue, i) => {
      expect(resolved[i]).toEqual(expectedCue(grammar[i]!));
    },
  );

  test("the VS Code grammar colours the table as the editor's tree does", async () => {
    expect(await compareEngines(source)).toEqual([]);
  });
});
