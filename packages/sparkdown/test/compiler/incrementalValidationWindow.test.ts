import { TreeCursor } from "@lezer/common";
import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { eachNodeTouching } from "../../src/compiler/syntax/cstTraversal";
import { cutIslands } from "../../src/compiler/syntax/storyBlocks";
import { containsUnreadToken } from "../../src/compiler/syntax/ruleNames";
import { compiledSurface, expectEditCompilesAsCold, expectSameSurface } from "../program/coldParity";

const URI = "inmemory:///main.sd";

function position(text: string, offset: number) {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
}

function changeAt(text: string, find: string, insert: string) {
  const from = text.indexOf(find);
  expect(from, `the script holds ${JSON.stringify(find)}`).toBeGreaterThanOrEqual(0);
  const to = from + find.length;
  return {
    change: { range: { start: position(text, from), end: position(text, to) }, text: insert },
    text: text.slice(0, from) + insert + text.slice(to),
  };
}

function openRegistry(text: string) {
  const registry = new SparkdownDocumentRegistry(["validations"]);
  registry.add({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  return registry;
}

function validations(registry: SparkdownDocumentRegistry) {
  const found: string[] = [];
  const iter = registry.annotations(URI).validations.iter(0);
  while (iter.value) {
    found.push(`${iter.from}-${iter.to} ${JSON.stringify(iter.value.type)}`);
    iter.next();
  }
  return found.sort();
}

function openCompiler(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
}

const diagnosticsOf = (compiler: SparkdownCompiler) =>
  (compiler.compile({ textDocument: { uri: URI } }).program.diagnostics?.[URI] ?? []).map((d) => JSON.stringify(d)).sort();

const surfaceOf = (compiler: SparkdownCompiler) =>
  compiledSurface(compiler, compiler.compile({ textDocument: { uri: URI } }).program);

type CursorMove = "enterChild" | "next" | "sibling";

function movesMade(moves: CursorMove[], run: () => void): number {
  const cursor = TreeCursor.prototype as unknown as Record<CursorMove, (...args: unknown[]) => unknown>;
  const originals = moves.map((move) => [move, cursor[move]] as const);
  let made = 0;
  for (const [move, original] of originals) {
    cursor[move] = function (...args) {
      made++;
      return original.apply(this, args);
    };
  }
  try {
    run();
  } finally {
    for (const [move, original] of originals) cursor[move] = original;
  }
  return made;
}

function script(scenes: number, middle: string) {
  const padding = (name: string) =>
    Array.from({ length: scenes }, (_, n) =>
      [
        `scene ${name}_${n}`,
        ":",
        `  The rain keeps falling on street ${n}.`,
        "hero:",
        `  Did you hear that, number ${n}?`,
        `& local seen_${n} = ${n} + 1`,
        "end",
        "",
      ].join("\n"),
    ).join("\n");
  return `store trust = 0\n\n${padding("before")}\n${middle}\n${padding("after")}`;
}

const PLAIN = `scene edited
hero:
  Quiet words here.
& trust = trust + 41
if trust > 1 then
  trust = 77
end
end
`;

const CHOICES = `scene edited
choose
  + Ask about the rain.
    hero:
      Quiet words here.
    & trust = trust + 41
  + Walk away.
    & trust = 77
end
end
`;

describe("validating an edit walks the statements it changed (I-3493)", () => {
  const edits: [label: string, middle: string, find: string, insert: string][] = [
    ["a dialogue line", PLAIN, "Quiet words", "Quiet, careful words"],
    ["an assignment", PLAIN, "+ 41", "+ 42"],
    ["a dialogue line in a choose block", CHOICES, "Quiet words", "Quiet, careful words"],
    ["an assignment in a choose block", CHOICES, "+ 41", "+ 42"],
  ];

  it.each(edits)("%s costs the same in a short and a long script", (_, middle, find, insert) => {
    const walkedIn = (scenes: number) => {
      const text = script(scenes, middle);
      const registry = openRegistry(text);
      const { change } = changeAt(text, find, insert);
      const walked = movesMade(["enterChild", "next"], () =>
        registry.update({ textDocument: { uri: URI, version: 2 }, contentChanges: [change] }),
      );
      expect(walked).toBeGreaterThan(0);
      return walked;
    };
    const short = walkedIn(10);
    const long = walkedIn(160);
    expect(long, `${short} nodes in the short script, ${long} in the long one`).toBeLessThan(short + 100);
  });
});

describe("the search for unread tokens reads the bodies an edit touches (I-3493)", () => {
  const define = (members: number) => {
    const others = (name: string) =>
      Array.from({ length: members }, (_, n) => `  function ${name}_${n}(a)\n    local b = a + ${n}\n    return b\n  end\n`).join("");
    return `define layer.gun as object {\n${others("before")}  function fire(a)\n    local edited = a + 41\n    return edited\n  end\n${others("after")}}\n`;
  };
  const layout = (buttons: number) => {
    const others = (name: string) => Array.from({ length: buttons }, (_, n) => `  button "${name} ${n}" @click={ print(${n}) }\n`).join("");
    return `layout main {\n${others("before")}  button "Go" @click={ print(1 + 41) }\n${others("after")}}\n`;
  };

  it.each([
    ["one method of a define", define],
    ["one event handler of a layout", layout],
  ] as [string, (others: number) => string][])("%s", (_, build) => {
    const searchedIn = (others: number) => {
      const text = build(others);
      const registry = openRegistry(text);
      const { change } = changeAt(text, "+ 41", "+ 42");
      return movesMade(["next"], () => registry.update({ textDocument: { uri: URI, version: 2 }, contentChanges: [change] }));
    };
    const short = searchedIn(4);
    const long = searchedIn(80);
    expect(short).toBeGreaterThan(0);
    expect(long, `${short} nodes among few neighbours, ${long} among many`).toBeLessThan(short + 100);
  });
});

describe("a walk over the nodes touching a range (I-3493)", () => {
  it("takes the same steps in a short and a long script", () => {
    const stepsIn = (scenes: number) => {
      const text = script(scenes, PLAIN);
      const tree = openRegistry(text).tree(URI)!;
      const from = text.indexOf("Quiet words");
      return movesMade(["enterChild", "next", "sibling"], () => eachNodeTouching(tree, from, from + 5, () => {}));
    };
    const short = stepsIn(10);
    const long = stepsIn(160);
    expect(long, `${short} steps in the short script, ${long} in the long one`).toBeLessThan(short + 20);
  });

  it("enters the nodes a whole-tree iteration enters for ranges at, inside and between nodes", () => {
    const text = script(6, CHOICES);
    const tree = openRegistry(text).tree(URI)!;
    const edges = [0, text.indexOf("choose"), text.indexOf("choose") + 3, text.indexOf("& trust = 77") - 1, text.length];
    for (let at = 7; at < text.length; at += 97) edges.push(at);
    for (const from of edges) {
      for (const to of [from, from + 1, from + 60, text.length]) {
        const iterated: string[] = [];
        tree.iterate({ from, to, enter: (ref) => void iterated.push(`${ref.name} ${ref.from}-${ref.to}`) });
        const walked: string[] = [];
        eachNodeTouching(tree, from, to, (ref) => void walked.push(`${ref.name} ${ref.from}-${ref.to}`));
        expect(walked, `${from} to ${to}`).toEqual(iterated);
      }
    }
  });

  it("enters nothing past the end and nothing under a node its caller declines", () => {
    const text = script(1, CHOICES);
    const tree = openRegistry(text).tree(URI)!;
    const entered = (from: number, to: number, declined?: string) => {
      const iterated: string[] = [];
      const enter = (names: string[]) => (ref: { name: string }) => {
        names.push(ref.name);
        return ref.name !== declined;
      };
      tree.iterate({ from, to, enter: enter(iterated) });
      const walked: string[] = [];
      eachNodeTouching(tree, from, to, enter(walked));
      expect(walked).toEqual(iterated);
      return walked;
    };
    expect(entered(text.length + 1, text.length + 5)).toEqual([]);
    const whole = entered(0, text.length);
    const block = whole.find((name) => /Choose.*_content$/.test(name))!;
    expect(entered(0, text.length, block).length).toBeLessThan(whole.length);
  });
});

const ISLANDS = `store trust = 0

scene start
& local first = 1
trust = trust + 1
The village waits.
if trust > 1 then
  trust = trust + 2
  Nothing moves.
end
hero:
  Quiet words here.
end

function answer(n)
  local total = n + 1
  local other = total + 2
  return other
end

define layer.gun as object {
  hp = 10
  function fire(n)
    local hits = n + 1
    return hits
  end
}

layout main {
  button "Go" @click={ print(1) }
}

scene last
The lamps go out.
trust = 5
Words {queue: first|second|third}.
end
`;

describe("an edited script reports what a fresh one does (I-3493)", () => {
  const sequences: [label: string, edits: [find: string, insert: string][]][] = [
    [
      "an island opened, edited far below and above, then closed",
      [
        ["trust = trust + 1\n", "trust = (trust + 1\n"],
        ["The lamps go out.", "The lamps go out slowly."],
        ["store trust = 0", "store trust = 10"],
        ["trust = 5", "trust = {5"],
        ["Quiet words", "Louder words"],
        ["trust = (trust + 1\n", "trust = (trust + 1)\n"],
        ["trust = {5", "trust = {5}"],
      ],
    ],
    [
      "an island that starts its block",
      [
        ["then\n  trust = trust + 2\n", "then trust = (trust + 2\n"],
        ["Nothing moves.", "Nothing moves here."],
        ["Quiet words", "Louder words"],
        ["then trust = (trust + 2\n", "then trust = trust + 2\n"],
      ],
    ],
    [
      "a repeat block that opens with an island",
      [
        ["hero:\n", "repeat trust = {1\nhero:\n"],
        ["Quiet words", "Louder words"],
        ["The lamps go out.", "The lamps go out slowly."],
        ["repeat trust = {1\n", "repeat trust = {1}\n"],
      ],
    ],
    [
      "an unread token written in a function, edited far away and in its own body, then removed",
      [
        ["local total = n + 1", "local total = n + 1 @"],
        ["The lamps go out.", "The lamps go out slowly."],
        ["local other = total + 2", "local other = total +"],
        ["return other", "return other )"],
        ["store trust = 0", "store trust = 10"],
        ["local total = n + 1 @", "local total = n + 1"],
        ["return other )", "return other"],
      ],
    ],
    [
      "a string left open in a table whose unread token is rows away",
      [
        ["local other = total + 2", "local other = {\n    n;\n    1;\n    2;\n    3;\n    4;\n    5;\n    @;\n  }"],
        ["    n;", "    word = 'left open;"],
        ["    word = 'left open;", "    n;"],
      ],
    ],
    [
      "an unread token written and removed rows below a string left open in the same table",
      [
        ["local other = total + 2", "local other = {\n    word = 'left open;\n    1;\n    2;\n    3;\n    4;\n    5;\n    6;\n  }"],
        ["    6;", "    @;"],
        ["The lamps go out.", "The lamps go out slowly."],
        ["store trust = 0", "store trust = 10"],
        ["    @;", "    6;"],
      ],
    ],
    [
      "a function's name broken below a string left open in an interpolation that runs to it",
      [
        ["Quiet words here.", "Quiet {trust:b( local\n1 = pcall(function() error(\no\", 0) end)\n  local make = function(n) return function() return n * 4 en\nfunction describe(n)\nend\ndo\n  function inner()\n  end\nend\nend\nfunction count(...)\nend\nfunction last...)"],
        ["function count(", "funxion count("],
        ["funxion count(", "function count("],
      ],
    ],
    [
      "an unread token written in a define's method, then in its header and among its members",
      [
        ["local hits = n + 1", "local hits = {\n      n;\n      1;\n      2;\n      3;\n      4;\n      5;\n      @;\n    }"],
        ["      n;", "      word = 'left open;"],
        ["function fire(n)", "function fire(n, 5)"],
        ["function fire(n, 5)", "function fire(n, @)"],
        ["hp = 10", "hp = 10 )"],
        ["function fire(n, @)", "function fire(n)"],
        ["hp = 10 )", "hp = 10"],
        ["      @;", "      6;"],
      ],
    ],
    [
      "an unread token written in an event handler and in an alternator's arm",
      [
        ["print(1)", "print(1 @)"],
        ["print(1 @)", "print('left open @)"],
        ["Quiet words", "Louder words"],
        ["|second|", "|second @|"],
        ["{queue: first|", "{queue: first +|"],
        ["print('left open @)", "print(2)"],
        ["|second @|", "|second|"],
      ],
    ],
    [
      "a function closed and reopened above an island",
      [
        ["trust = 5", "trust = (5"],
        ["  return other\nend", "  return other"],
        ["The lamps go out.", "The lamps go out slowly."],
        ["  return other", "  return other\nend"],
      ],
    ],
  ];

  const compareAfterEach = (edits: [find: string, insert: string][], look: (fresh: SparkdownDocumentRegistry, text: string) => void) => {
    let text = ISLANDS;
    const registry = openRegistry(text);
    const compiler = openCompiler(text);
    diagnosticsOf(compiler);
    let version = 2;
    for (const [find, insert] of edits) {
      const edit = changeAt(text, find, insert);
      text = edit.text;
      const params = { textDocument: { uri: URI, version: version++ }, contentChanges: [edit.change] };
      registry.update(params);
      compiler.updateDocument(params);
      const label = `${JSON.stringify(find)} to ${JSON.stringify(insert)}`;
      const fresh = openRegistry(text);
      look(fresh, text);
      expect(validations(registry), `annotations after ${label}`).toEqual(validations(fresh));
      expect(diagnosticsOf(compiler), `diagnostics after ${label}`).toEqual(diagnosticsOf(openCompiler(text)));
      expectSameSurface(surfaceOf(compiler), surfaceOf(openCompiler(text)), `after ${label}`);
    }
  };

  it.each(sequences)("%s", (_, edits) => {
    let cut = 0;
    let unread = 0;
    compareAfterEach(edits, (fresh, text) => {
      const tree = fresh.tree(URI)!;
      cut += cutIslands(tree, text).length;
      unread += containsUnreadToken(tree.topNode) ? 1 : 0;
    });
    expect(cut + unread, "the edits write an island or a token under test").toBeGreaterThan(0);
  });

  it("a quote written and removed rows above a string left open in the same event handler", () => {
    const marked: boolean[] = [];
    compareAfterEach(
      [
        ["print(1)", "print({\n    1;\n    2;\n    3;\n    4;\n    5;\n    6;\n  })\n  [[ print(2)"],
        ["    1;", "  '    1;"],
        ["  '    1;", "    1;"],
      ],
      (fresh) => marked.push(validations(fresh).some((mark) => mark.includes("Malformed string"))),
    );
    expect(marked).toEqual([false, true, false]);
  });

  it.each([
    [
      "a brace typed in a call above it",
      "}",
      "function f0(a, b)\n  print(a<HERE>,\n  )\n  t = { a = 1, 2,\n    b = }\n  t = { a = 1, 2,\n    b = \"\n  end",
    ],
    [
      "a quote typed in a call above it",
      '"',
      "function f1(a, b)\n  t = { a = 1, 2,\n    b = }\n  p<HERE>rint(a,\n  )\n  Hi, Bob\n  Another line\n  local then= 'open",
    ],
    [
      "a plus sign typed in a loop below it",
      " +",
      "store trust = 0\nfunction f0(a, b)\n  local q = 'open\n  repeat\n    a()\n  until\n  repeat\n    a(\")\n  until\n  local s = `hi {a\n  }`\n <HERE> repeat\n  until",
    ],
  ])("a string left open in a function, with %s (I-4374)", (_, insert, source) => {
    const registry = openRegistry(source.replace("<HERE>", ""));
    expect(validations(registry).join("|")).toContain("Malformed string");
    const at = position(source, source.indexOf("<HERE>"));
    registry.update({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: at, end: at }, text: insert }],
    });
    const fresh = validations(openRegistry(source.replace("<HERE>", insert)));
    expect(validations(registry)).toEqual(fresh);
    const offset = source.indexOf("<HERE>");
    expectEditCompilesAsCold(source.replace("<HERE>", ""), offset, offset, insert);
  });
});

describe("a check that reads past the window of an edit reports what a fresh one does (I-4438)", () => {
  const NAME_ON_LATER_LINE = "Expected identifier after '.' on the same line";
  const cases: [label: string, source: string, insert: string, message: string, reported: { before: boolean; after: boolean }][] = [
    [
      "a dangling dot whose next word turns into a keyword",
      "The village waits {count(trust)} and {queue: fi'st|second|third}.\n  - local a = {\n     [[ 0;\n  - Words here.\nend\nif trust > 1 then\nend\n\nfunction answer(n)\n<HERE>  local total = n + 1\n]]    print({\n",
      "]]",
      NAME_ON_LATER_LINE,
      { before: true, after: false },
    ],
    [
      "a dangling dot whose next word turns from a keyword into a name",
      "ne sta[[rt\n  The (trust)} and ;{queue he said {trust}.\n   \"a\",\n      \"b\" }\n    print(z)\n  end\nend\n\n--[[ a note\n over lines ]]\nlo<HERE>cal\n",
      "then",
      NAME_ON_LATER_LINE,
      { before: false, after: true },
    ],
    [
      "a missing then whose next word leaves a comment opened far above",
      "<HERE> - local a = --[[{\n      0;\nfunction answer(n)\n  if n > 1 thenfunction(\nend\n",
      "'",
      "Expected 'then' when parsing if statement, got 'end'",
      { before: false, after: true },
    ],
    [
      "a missing then under a keyword glued to an at sign, with a word typed far below",
      "foo (h(a: number)\n  if@ a$ > 1\n    }-- a\n\n    --[[ }b\n    ]]\n  the1en\n    v = t.\n\n-- c\n\n<HERE>  end)\nend\n",
      "then",
      "Expected 'then' when parsing if statement, got '$'",
      { before: true, after: true },
    ],
    [
      "a number in a function whose braces above gain a character no reading knows",
      "{<HERE>\"\nfunction({;\nx\n0w)\n",
      "\\",
      "Malformed number",
      { before: true, after: false },
    ],
  ];

  it.each(cases)("%s", (_, source, insert, message, reported) => {
    const registry = openRegistry(source.replace("<HERE>", ""));
    expect(validations(registry).some((mark) => mark.includes(message))).toBe(reported.before);
    const at = position(source, source.indexOf("<HERE>"));
    registry.update({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: at, end: at }, text: insert }],
    });
    const fresh = validations(openRegistry(source.replace("<HERE>", () => insert)));
    expect(fresh.some((mark) => mark.includes(message))).toBe(reported.after);
    expect(validations(registry)).toEqual(fresh);
    const offset = source.indexOf("<HERE>");
    expectEditCompilesAsCold(source.replace("<HERE>", ""), offset, offset, insert);
  });

  it("checks again only the statement whose next word changed", () => {
    const [, source, insert] = cases[0]!;
    const walkedIn = (lines: number) => {
      const long = source.replace("end\nif", `end\n${"The hero waits\n".repeat(lines)}if`);
      const text = long.replace("<HERE>", "");
      const registry = openRegistry(text);
      const { change, text: edited } = changeAt(text, "  local total", `${insert}  local total`);
      registry.update({ textDocument: { uri: URI, version: 2 }, contentChanges: [change] });
      const marks = validations(registry);
      expect(marks).toEqual(validations(openRegistry(edited)));
      expect(marks.some((mark) => mark.includes(NAME_ON_LATER_LINE))).toBe(false);
      return registry.validationNodes(URI)!;
    };
    expect(walkedIn(400)).toBeLessThanOrEqual(walkedIn(20) + 10);
  });
});
