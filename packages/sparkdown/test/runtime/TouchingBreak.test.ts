import { describe, expect, test } from "vitest";
import {
  collectDiagnostics,
  continueShowedSomething,
  cueText,
  shownParts,
  makeRuntimeStoryFromSource, type RecordingContext, type CorpusStory,
} from "./runtimeRecordingHarness";

interface Step {
  text: string;
  target?: string;
  character?: string;
  pause?: boolean;
  extend?: boolean;
  continues?: boolean;
}

function steps(story: CorpusStory): Step[] {
  const out: Step[] = [];
  let guard = 0;
  while (story.canContinue && guard++ < 50) {
    story.Continue();
    if (!continueShowedSomething(story)) continue;
    const step: Step = { text: shownParts(story.currentParts) };
    for (const table of story.currentDisplayInstructions) {
      const read = (key: string) =>
        (table.value?.get(key) as { value?: unknown } | undefined)?.value;
      const target = read("target");
      if (typeof target === "string" && step.target === undefined) step.target = target;
      const character = cueText(read("cue"));
      if (character !== undefined && step.character === undefined) step.character = character;
      for (const key of ["pause", "extend", "continues"] as const) {
        if (read(key) === true) step[key] = true;
      }
    }
    out.push(step);
  }
  return out;
}

const UNDECLARED = /^unresolved-name .*"type":"character"/;

function inStart(source: string): string {
  const header = source.search(/^scene /m);
  const body = header < 0 ? source : source.slice(0, header);
  const rest = header < 0 ? "" : source.slice(header);
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const indented = body.replace(/^(?=[^\r\n])/gm, "  ");
  return `scene start${eol}${indented}end${eol}${rest}`;
}

function run(context: RecordingContext, source: string): { steps: Step[]; warnings: string[] } {
  const ctx = makeRuntimeStoryFromSource(inStart(source), context);
  expect(ctx.errorMessages).toEqual([]);
  expect(
    ctx.warningMessages.filter((message) => !UNDECLARED.test(message)),
  ).toEqual([]);
  const warnings: string[] = [];
  ctx.story.onError = (message) => {
    warnings.push(message);
  };
  return { steps: steps(ctx.story), warnings };
}

describe("a `>` break that touches the words around it", () => {
  test("`HERO: Hi.>Bye.` is two steps that both carry HERO", (context) => {
    expect(run(context, `HERO: Hi.>Bye.\n`).steps).toEqual([
      { text: "Hi.\n", target: "dialogue", character: "HERO", pause: true },
      { text: "Bye.\n", target: "dialogue", character: "HERO" },
    ]);
  });

  test.for([
    ["touching both words", `A>B\n`],
    ["touching the word after", `A >B\n`],
    ["touching the word before", `A> B\n`],
    ["in a nested block", `:\n  A>B\n`],
    ["in a dialogue block", `HERO:\n  A>B\n`],
  ] as const)("%s shows the beats `A > B` shows", ([_label, source], context) => {
    const spaced = source.replace(/ ?> ?/, " > ");
    expect(run(context, source).steps).toEqual(run(context, spaced).steps);
    expect(run(context, source).steps.map((step) => step.text)).toEqual(["A\n", "B\n"]);
  });

  test("`A>` at the end of a line is a break", (context) => {
    expect(run(context, `A>\nB\n`).steps).toEqual(run(context, `A >\nB\n`).steps);
    expect(run(context, `A>\nB\n`).steps[0]).toMatchObject({ text: "A\n", pause: true });
    expect(run(context, `:\n  A>\n  B\n`).steps).toEqual(run(context, `:\n  A >\n  B\n`).steps);
  });

  test("`>Hello` is a lone `>` followed by a `Hello` line", (context) => {
    expect(run(context, `>Hello\n`).steps).toEqual(run(context, `> Hello\n`).steps);
    expect(run(context, `>Hello\n`).steps.map((step) => step.text)).toEqual([
      "\n",
      "Hello\n",
    ]);
  });

  test("`Abso>..` then `lutely.` reads the break the next line joins", (context) => {
    for (const [touching, spaced] of [
      [`Abso>..\nlutely.\nAfter.\n`, `Abso >..\nlutely.\nAfter.\n`],
      [`Abso>..\n..lutely.\nAfter.\n`, `Abso >..\n..lutely.\nAfter.\n`],
      [`:\n  Abso>..\n  ..lutely.\nAfter.\n`, `:\n  Abso >..\n  ..lutely.\nAfter.\n`],
    ]) {
      const result = run(context, touching!);
      expect(result.steps).toEqual(run(context, spaced!).steps);
      expect(result.warnings).toEqual(run(context, spaced!).warnings);
      expect(result.steps[0]).toMatchObject({ text: "Abso\n", pause: true });
    }
    expect(
      run(context, `Abso>..\n..lutely.\nAfter.\n`).steps.map((step) => step.text),
    ).toEqual(["Abso\n", "lutely.\n", "After.\n"]);
  });

  test("`Abso>..lutely.` is the mid-line break `Abso >..lutely.` is", (context) => {
    for (const [touching, spaced] of [
      [`Abso>..lutely.\nAfter.\n`, `Abso >..lutely.\nAfter.\n`],
      [`A>.. B\nAfter.\n`, `A >.. B\nAfter.\n`],
    ]) {
      expect(run(context, touching!)).toEqual(run(context, spaced!));
    }
    expect(run(context, `Abso>..lutely.\nAfter.\n`).steps).toEqual([
      { text: "Abso\n", target: "action", pause: true },
      { text: "lutely.\n", target: "action" },
      { text: "After.\n", target: "action" },
    ]);
  });

  test("`Abso..>..lutely.` carries on in the same box after the click", (context) => {
    const result = run(context, `Abso..>..lutely.\nAfter.\n`);
    expect(result).toEqual(run(context, `Abso.. >..lutely.\nAfter.\n`));
    expect(result.warnings).toEqual([]);
    const [before, after] = result.steps;
    expect(before).toMatchObject({ text: "Abso\n", pause: true, extend: true });
    expect(after).toMatchObject({ text: "lutely.\n", continues: true });
  });

  test("`Abso..>` then `..lutely.` carries on as `Abso.. >` does", (context) => {
    for (const [touching, spaced] of [
      [`Abso..>\n..lutely.\nAfter.\n`, `Abso.. >\n..lutely.\nAfter.\n`],
      [
        `HERO:\n  Abso..>\n  ..lutely.\nAfter.\n`,
        `HERO:\n  Abso.. >\n  ..lutely.\nAfter.\n`,
      ],
    ]) {
      const result = run(context, touching!);
      expect(result).toEqual(run(context, spaced!));
      expect(result.warnings).toEqual([]);
      expect(result.steps[0]).toMatchObject({ pause: true, extend: true });
      expect(result.steps[1]).toMatchObject({ continues: true });
    }
  });

  test("an escaped `>` before a line-ending `..` is text the next line joins", (context) => {
    const result = run(context, `A\\>..\n..B\nAfter.\n`);
    expect(result.warnings).toEqual([]);
    expect(result.steps.map((step) => step.text)).toEqual([
      "A>B\n",
      "After.\n",
    ]);
    expect(result.steps.some((step) => step.pause)).toBe(false);
  });

  test("a touching break splits a CRLF line as it splits an LF one", (context) => {
    const inline = run(context, `A>B\r\nC>\r\nD\r\n`).steps;
    expect(inline).toEqual(run(context, `A>B\nC>\nD\n`).steps);
    expect(inline).toEqual(run(context, `A > B\nC >\nD\n`).steps);
    expect(inline.map((step) => step.text)).toEqual([
      "A\n",
      "B\n",
      "C\n",
      "D\n",
    ]);
    const block = run(context, `HERO:\r\n  A>B\r\n  C>\r\n  D\r\n`).steps;
    expect(block).toEqual(run(context, `HERO:\n  A>B\n  C>\n  D\n`).steps);
    expect(block).toEqual(run(context, `HERO:\n  A > B\n  C >\n  D\n`).steps);
    expect(block.map((step) => step.text)).toEqual(["A\n", "B\nC\n", "D\n"]);
  });

  test("a parenthetical before a touching break stays a parenthetical", (context) => {
    for (const [touching, spaced] of [
      [`HERO:\n  (softly)>Quiet.\n`, `HERO:\n  (softly) > Quiet.\n`],
      [`HERO:\n  (softly)>=z\n`, `HERO:\n  (softly) > =z\n`],
    ]) {
      const result = run(context, touching!);
      expect(result).toEqual(run(context, spaced!));
      expect(result.steps.length).toBe(2);
      expect(result.steps[0]).toMatchObject({ pause: true });
    }
  });

  test("a line's tags stay with the beat a touching line-end break ends", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      inStart(`HERO:\n  Hi.># first\n  Bye. # second\n`), context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("Hi.\n");
    expect(ctx.story.currentTags).toEqual(["first"]);
    expect(ctx.story.Continue()).toBe("Bye.\n");
    expect(ctx.story.currentTags).toEqual(["second"]);
  });

  test("each `>` of `>>` is a break, and so is the `>` of `>=`", (context) => {
    for (const [touching, spaced] of [
      [`A>>B\n`, `A > > B\n`],
      [`A >> B\n`, `A > > B\n`],
      [`x>=y\n`, `x > =y\n`],
      [`x >= y\n`, `x > = y\n`],
    ]) {
      expect(run(context, touching!)).toEqual(run(context, spaced!));
    }
    expect(run(context, `A>>B\n`).steps.map((step) => step.text)).toEqual([
      "A\n",
      "\n",
      "B\n",
    ]);
    expect(run(context, `x >= y\n`).steps.map((step) => step.text)).toEqual([
      "x\n",
      "= y\n",
    ]);
  });

  test("an escaped `>` and a text command's `>` are text", (context) => {
    for (const [source, shown] of [
      [`A \\> B\n`, "A > B\n"],
      [`A\\>B\n`, "A>B\n"],
      [`Go <wait 1> now.\n`, "Go <wait> now.\n"],
      [`Go <wait 1 > now.\n`, "Go <wait> now.\n"],
    ] as const) {
      expect(run(context, source).steps).toEqual([{ text: shown, target: "action" }]);
    }
  });

  test("a divert or tunnel keeps its arrow", (context) => {
    const divert = run(context, `A ->b\n\nscene b\n  B\nend\n`);
    expect(divert.steps.map((step) => step.text)).toEqual(["A B\n"]);
    expect(divert.steps.some((step) => step.pause)).toBe(false);
    const tunnel = run(context, `->->\n`);
    expect(tunnel.steps).toEqual([]);
  });

  test("`-->` is a `-` followed by a divert", (context) => {
    for (const [dashed, shown] of [
      [`A-->later\n`, "A-Later.\n"],
      [`A --> later\n`, "A -Later.\n"],
      [`A--->later\n`, "A--Later.\n"],
    ]) {
      const scene = `\nscene later\n  Later.\nend\n`;
      expect(run(context, `${dashed}${scene}`).steps).toEqual([
        { text: shown, target: "action" },
      ]);
    }
    const dashed = collectDiagnostics(inStart(`A-->nowhere\n`)).errorMessages;
    expect(dashed).not.toEqual([]);
    expect(dashed).toEqual(
      collectDiagnostics(inStart(`A->nowhere\n`)).errorMessages,
    );
  });

  test.for([
    ["after a spaced break", `Before > -> later\n`],
    ["after a touching break", `Before>->later\n`],
    ["after a cue", `HERO: -> later\n`],
    ["on a block line", `:\n  Before\n  -> later\n`],
    ["on a dialogue block line", `HERO:\n  -> later\n`],
  ] as const)("a divert %s still diverts", ([_label, source], context) => {
    const shown = run(context, `${source}\nscene later\n  Later.\nend\n`).steps.map(
      (step) => step.text,
    );
    expect(shown.some((text) => text.includes("->"))).toBe(false);
    expect(shown.at(-1)).toMatch(/Later\.\n$/);
  });

  test("a divert after a break keeps the break's beat first", (context) => {
    for (const source of [`Before > -> later\n`, `Before>->later\n`]) {
      const { steps: out } = run(context, `${source}\nscene later\n  Later.\nend\n`);
      expect(out.map((step) => step.text)).toEqual(["Before\n", "Later.\n"]);
      expect(out[0]).toMatchObject({ pause: true });
    }
  });

  test("a `..` right before a `>` is glue, whatever follows the `>`", (context) => {
    for (const [touching, spaced] of [
      [`Epsilon..>zeta\nAfter.\n`, `Epsilon.. >zeta\nAfter.\n`],
      [`Alpha..>=beta\nAfter.\n`, `Alpha.. >=beta\nAfter.\n`],
      [`Gamma..>>delta\nAfter.\n`, `Gamma.. > >delta\nAfter.\n`],
    ]) {
      const result = run(context, touching!);
      expect(result).toEqual(run(context, spaced!));
      expect(result.steps[0]).toMatchObject({ pause: true, extend: true });
    }
  });

  test("a cue's `[>]` is a character position, not a break", (context) => {
    const { steps: shown } = run(context, `HERO [>]:\n  Hi.\n`);
    expect(shown).toEqual([
      { text: "Hi.\n", target: "dialogue", character: "HERO [right]" },
    ]);
  });
});
