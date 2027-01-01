import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  type Cell,
  VALUES,
  renderedBeat,
  renderedChoiceBeats,
  script,
  show,
} from "./harness/displayStyleHarness";

const SPARKDOWN_SOURCE = fileURLToPath(
  new URL("../../../sparkdown/src/", import.meta.url),
);

const PRODUCER_SITE =
  /buildDisplayCall\(|buildOrderedDisplayCall\(|buildLoadCall\(|outputWhenComplete = true|PushToOutputStream\(|emit\(Op\.Out/g;

const NO_VALUE = "no value: ";

const KNOWN_PRODUCER_SITES: Record<string, { sites: number; carries: string[] }> = {
  "compiler/lower/expression/lowerExpression.ts": {
    sites: 1,
    carries: [`${NO_VALUE}a value inside a Luau string, which stays plain text`],
  },
  "compiler/lower/expression/lowerStoryText.ts": {
    sites: 1,
    carries: ["a value inside a story-text literal"],
  },
  "compiler/lower/lowerers/lowerAssetLine.ts": {
    sites: 1,
    carries: [`${NO_VALUE}an asset line's command text`],
  },
  "compiler/lower/lowerers/lowerChoice.ts": {
    sites: 3,
    carries: [
      "a value in a choice's start text, in the menu",
      "a value in a choice's suppressed text, in the menu",
      "a value in a choice's start text, in the output",
      "a value in a choice's inner text, in the output",
      "a value in the output of a tagged choice",
    ],
  },
  "compiler/lower/display/alternators.ts": {
    sites: 2,
    carries: ["a braced alternator's value", `${NO_VALUE}an arm's text, where braces are text`],
  },
  "compiler/lower/display/displayCall.ts": {
    sites: 3,
    carries: [`${NO_VALUE}the compiler's route, displayText, which confines every non-text part`],
  },
  "compiler/lower/display/displayCalls.ts": {
    sites: 3,
    carries: [
      "a block dialogue line",
      "a line glued to the next",
      "a line carried on after a break",
    ],
  },
  "compiler/lower/display/displaySegments.ts": {
    sites: 2,
    carries: [
      "an interpolation in a display line",
      "an inline conditional's value",
      "a braced alternator's value",
      "a function's return value",
    ],
  },
  "compiler/lower/display/tagContent.ts": {
    sites: 2,
    carries: [`${NO_VALUE}tag content, which currentTags reads as written`],
  },
  "compiler/lower/weave/diverts.ts": {
    sites: 1,
    carries: [`${NO_VALUE}a load arrow's directive`],
  },
  "inkjs/compiler/Parser/ParsedHierarchy/ChoiceStartValue.ts": {
    sites: 1,
    carries: [
      "a value in a choice's start text, in the menu",
      "a value in a choice's start text, in the output",
      "a value in the output of a tagged choice",
    ],
  },
  "inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression.ts": {
    sites: 1,
    carries: [`${NO_VALUE}the runtime's route, Op.Out, which confines a value written outside a capture`],
  },
  "ts-vm/ProgramStory.ts": {
    sites: 12,
    carries: [`${NO_VALUE}script text, run marks, newlines, tags, captures and Op.Out, the runtime's route`],
  },
  "ts-vm/ProgramStoryState.ts": {
    sites: 1,
    carries: [`${NO_VALUE}PushToOutputStream itself`],
  },
  "ts-vm/StdLib.ts": {
    sites: 6,
    carries: [
      "display(text)",
      "display(text) inside a function called in a line",
      "a script's own display() table",
    ],
  },
  "ts-vm/evaluation.ts": {
    sites: 2,
    carries: [`${NO_VALUE}tags kept across a function's output or a captured run list`],
  },
};

describe("the producers of display text are the ones the confinement test covers", () => {
  test("no producer site was added or removed without updating the producer cases", () => {
    const found: Record<string, number> = {};
    for (const entry of readdirSync(SPARKDOWN_SOURCE, { recursive: true })) {
      const file = String(entry).split(sep).join("/");
      if (!file.endsWith(".ts") || file.startsWith("tests/") || file.endsWith(".test.ts")) {
        continue;
      }
      const count = readFileSync(join(SPARKDOWN_SOURCE, file), "utf8").match(PRODUCER_SITE)?.length ?? 0;
      if (count > 0) found[file] = count;
    }
    expect(found).toEqual(
      Object.fromEntries(
        Object.entries(KNOWN_PRODUCER_SITES).map(([file, { sites }]) => [file, sites]),
      ),
    );
    const names = new Set(PRODUCERS.map((p) => p.name));
    for (const { carries } of Object.values(KNOWN_PRODUCER_SITES)) {
      for (const carried of carries) {
        if (!carried.startsWith(NO_VALUE)) expect(names).toContain(carried);
      }
    }
  });
});

interface Producer {
  name: string;
  target: string;
  body: string;
  declarations?: string;
  chosen?: boolean;
}

const choice = (line: string) => `choose\n    + ${line}\n      Done.\n  end`;

const PRODUCERS: Producer[] = [
  { name: "an interpolation in a display line", target: "action", body: "*s {v} t* u" },
  { name: "a value inside a story-text literal", target: "action", body: "{@`*s {v} t* u`}" },
  { name: "an inline conditional's value", target: "action", body: `*s {if true then v else ""} t* u` },
  { name: "a braced alternator's value", target: "action", body: `*s {queue | v | "x" end} t* u` },
  {
    name: "a function's return value",
    target: "action",
    body: "*s {f()} t* u",
    declarations: "function f()\n  return v\nend\n",
  },
  { name: "a block dialogue line", target: "dialogue", body: "NOVA:\n    *s {v} t* u" },
  { name: "a line glued to the next", target: "action", body: "*s {v} t* ..\n  .. u" },
  { name: "a line carried on after a break", target: "action", body: "*s {v} t* .. >\n  .. u" },
  { name: "display(text)", target: "action", body: "& display(v)" },
  {
    name: "display(text) inside a function called in a line",
    target: "action",
    body: "*s {f()} t* u",
    declarations: `function f()\n  display(v)\n  return ""\nend\n`,
  },
  { name: "a script's own display() table", target: "action", body: `& display({ target = "action", text = v })` },
  { name: "a value in a choice's start text, in the menu", target: "choice 0", body: choice("*s {v} t* u") },
  { name: "a value in a choice's suppressed text, in the menu", target: "choice 0", body: choice("x [*s {v} t* u] w") },
  { name: "a value in a choice's start text, in the output", target: "action", body: choice("*s {v} t* u"), chosen: true },
  { name: "a value in a choice's inner text, in the output", target: "action", body: choice("x [w] *s {v} t* u"), chosen: true },
  { name: "a value in the output of a tagged choice", target: "action", body: choice("*s {v} t* u # tag"), chosen: true },
  {
    name: "a defined character's name",
    target: "speakername",
    body: "nova: hello",
    declarations: "define character.nova {\n  name = v\n}\n",
  },
];

const HOSTILE_VALUES: [value: string, text: string][] = [
  ["*a", "*a"],
  ["**b", "**b"],
  ["_c", "_c"],
  ["^d", "^d"],
  ["~~e", "~~e"],
  ["::f", "::f"],
  ["`g", "`g"],
  ["x\\u{E002}y", "x\u{E002}y"],
  ["\\u{E010}\\u{E021}z", "\u{E010}\u{E021}z"],
  ["h\\\\", "h\\"],
  ["*i*", "*i*"],
  ["/j/", "/j/"],
  ["-k-", "-k-"],
  ["<b>l</b>", "<b>l</b>"],
  ["<speed=0.5>m", "<speed=0.5>m"],
  ["[[show portrait n]]o", "[[show portrait n]]o"],
  ["((play p))q", "((play p))q"],
];

const renderProducer = async (producer: Producer, value: string) => {
  const source = script(
    producer.body,
    `${VALUES}store v = "${value}"\n${producer.declarations ?? ""}`,
  );
  if (producer.chosen) {
    return (await renderedChoiceBeats(source)).echo(producer.target);
  }
  return (await renderedBeat(source))(producer.target);
};

const plainRenders = new Map<string, Promise<Cell[]>>();

describe("every producer of display text shows a value it carries as written", () => {
  test.each(
    PRODUCERS.flatMap((p) => HOSTILE_VALUES.map(([value, text]) => [p.name, value, text, p] as const)),
  )("%s, with the value %s", async (_name, value, text, producer) => {
    if (!plainRenders.has(producer.name)) {
      plainRenders.set(producer.name, renderProducer(producer, "M"));
    }
    const plain = await plainRenders.get(producer.name)!;
    const at = plain.findIndex(({ char }) => char === "M");
    expect(at).toBeGreaterThanOrEqual(0);
    const before = plain.slice(0, at);
    const after = plain.slice(at + 1);
    const cells = await renderProducer(producer, value);
    const middle = cells.slice(before.length, cells.length - after.length);
    expect(show(cells.slice(0, before.length))).toBe(show(before));
    expect(show(cells.slice(cells.length - after.length))).toBe(show(after));
    const valueStyle = plain[at]!.style;
    expect(show(middle)).toBe(
      show([...text].map((char) => ({ char, style: valueStyle }))),
    );
  });
});
