import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { dumpTree, stripAnsi } from "./grammarSnapshot";

const HERE = dirname(fileURLToPath(import.meta.url));
const GUIDE = resolve(HERE, "../../docs/guide");
const URI = "file:///proj/main.sd";

const sparkdownBlocks = (text: string): string[] =>
  [...text.matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

function compile(files: string | Record<string, string>, entry = URI) {
  const entries = typeof files === "string" ? { [URI]: files } : files;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: Object.entries(entries).map(([uri, text]) => ({
      uri,
      type: "script",
      name: uri.split("/").at(-1)!.split(".")[0]!,
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })),
  } as any);
  return compiler.compile({ textDocument: { uri: entry } }).program;
}

const diagnosticsOf = (program: ReturnType<typeof compile>, uri = URI) =>
  (program.diagnostics?.[uri] ?? []).map((d) => ({
    code: d.code,
    line: d.range.start.line,
    character: d.range.start.character,
    end: d.range.end.character,
    message: typeof d.message === "string" ? d.message : d.message.value,
  }));

describe("bare (text) directive grammar, warnings & guide (#3234)", () => {
  test("parses bare (text) as TextDirective alone and in a sentence across every story line kind, supports nested parens, and keeps literal forms plain text", () => {
    const cases = [
      ["action alone", "scene s\n  (sighs)\nend\n"],
      ["action sentence", "scene s\n  She pauses (quietly) by the door.\nend\n"],
      ["inline action", "scene s\n  : (sighs) Then leaves.\nend\n"],
      ["block action", "scene s\n  :\n    (sighs)\n    She leaves (slowly).\nend\n"],
      ["dialogue alone", "scene s\n  MC:\n    (sighs)\n    Fine.\nend\n"],
      ["dialogue sentence", "scene s\n  MC: I mean I could just tell her. (Not that she would care.)\nend\n"],
      ["heading alone", "scene s\n  $: (MINIGAME 1A)\nend\n"],
      ["heading sentence", "scene s\n  $: HALLWAY (NIGHT)\nend\n"],
      ["title alone", "scene s\n  ^: (PART ONE)\nend\n"],
      ["title sentence", "scene s\n  ^: ACT I (PROLOGUE)\nend\n"],
      ["transitional alone", "scene s\n  %: (FADE OUT)\nend\n"],
      ["transitional sentence", "scene s\n  %: CUT TO (SLOWLY)\nend\n"],
      ["@name alone", "scene s\n  @note: (reminder)\nend\n"],
      ["@name sentence", "scene s\n  @note: Buy milk (whole)\nend\n"],
    ] as const;

    for (const [label, src] of cases) {
      const tree = stripAnsi(dumpTree(src));
      expect(tree, label).toContain("TextDirective");
      expect(tree, label).not.toContain("ParentheticalLine");
      expect(tree, label).not.toContain("AssetCommandControl");
    }

    const nested = stripAnsi(dumpTree("scene s\n  (she said (quietly))\nend\n"));
    expect(nested).toContain("TextDirective [10..30]");
    expect(nested).toContain('TextDirectiveEndMark [29..30]: ")"');
    expect(nested.match(/\bTextDirective \[/g)).toHaveLength(1);

    const escaped = stripAnsi(dumpTree("scene s\n  A young man \\(age 18\\) looks up.\nend\n"));
    expect(escaped).not.toContain("TextDirective");

    const raw = stripAnsi(dumpTree("scene s\n  `(not a directive)`\nend\n"));
    expect(raw).not.toContain("TextDirective");

    const unclosed = stripAnsi(dumpTree("scene s\n  Wait (unclosed paren here\nend\n"));
    expect(unclosed).not.toContain("TextDirective");

    const choiceLabel = stripAnsi(
      dumpTree(
        "scene s\n  choose\n    + [Go (quietly) upstairs.]\n      Done.\n    + Go (quietly) [really (quietly)] now.\n      Done.\n  end\nend\n",
      ),
    );
    expect(choiceLabel).not.toContain("TextDirective");

    const bareColon = stripAnsi(
      dumpTree(
        "scene s\n  (Score: 42)\n  Alice (Score: 42)\n  ((sighs) note: leave)\n  ((Score: 42) total)\n  (a (b (c)): d)\n  (a\\) b: c)\n  (`a: b`)\n  Alice (`a: b`)\n  She says (`a: b`).\n  Alice (`foo: bar` baz)\n  Alice (foo `a: b` bar)\n  Alice (``a: b``)\n  Alice (```a: b```)\n  Alice (`a\\: b c: d`)\n  Alice (`a\\: b` c: d)\n  Alice (``a\\: b`` c: d)\n  Alice (```a\\: b``` c: d)\n  Alice (`a\\: ` b: c)\nend\n",
      ),
    );
    expect(bareColon).not.toContain("InlineDialogue");
    expect(bareColon).not.toContain("BlockDialogue");
    expect(bareColon.match(/\bTextDirective \[/g)).toHaveLength(18);

    const bracketClosedInBackticks = stripAnsi(dumpTree("scene s\n  Alice (`a)` b: c)\nend\n"));
    expect(bracketClosedInBackticks).toContain("InlineDialogue");

    const escapedColonInBacktickCue = stripAnsi(
      dumpTree("scene s\n  Alice (`a\\: b`): hi\nend\n"),
    );
    expect(escapedColonInBacktickCue).toContain("InlineDialogue");
    expect(escapedColonInBacktickCue).not.toContain("TextDirective");

    const blockCommentInParen = stripAnsi(dumpTree("scene s\n  (hello /* ) */ world)\nend\n"));
    expect(blockCommentInParen).toContain("TextDirective [10..31]");
    expect(blockCommentInParen).toContain('TextDirectiveEndMark [30..31]: ")"');

    const midWrite = stripAnsi(dumpTree("scene s\n  (she said write banner Hello)\n  (please erase banner)\nend\n"));
    expect(midWrite.match(/\bTextDirective \[/g)).toHaveLength(2);
    expect(midWrite).not.toContain("AssetCommandControl");
    expect(diagnosticsOf(compile("scene start\n  (she said write banner Hello)\n  (please erase banner)\nend\n"))).toEqual([]);

    const emptyParens = stripAnsi(dumpTree("scene start\n  ()\nend\n"));
    expect(emptyParens).not.toContain("TextDirective");
    expect(diagnosticsOf(compile("scene start\n  ()\nend\n"))).toEqual([]);

    const cueParen = stripAnsi(dumpTree("scene start\n  (whispering):\n    Hi.\nend\n"));
    expect(cueParen).toContain("DialogueCharacterName");
    expect(cueParen).not.toContain("TextDirective");
  });

  test("warns off-screen on a bare form in an action line when only dialogue declares the fallback element, and never on dialogue or hidden <!>", () => {
    const source = `define character.MC {
  name = "MC"
}

replace layout dialogue in textbox {
  speakerinfo {
    speakername #clear { text }
    speakerparen #clear { text }
  }
  parenthetical #clear { text }
  dialogue #clear { text }
}

scene start
  A young man (age 18) looks up.
  <!>(beat)
  <!> \\ (chained)
  (write speakername <!> Secret) (sighs)
  <!>hidden</!> (sighs)
  MC:
    (sighs)
    Fine.
end
`;
    const diags = diagnosticsOf(compile(source));
    expect(diags).toHaveLength(3);
    expect(diags[0]?.code).toBe("write-target");
    expect(diags[0]?.line).toBe(14);
    expect(diags[0]?.message).toContain("off screen");
    expect(diags[0]?.message).toContain("`parenthetical`");
    expect(diags[0]?.message).toContain("`action`");
    expect(diags[1]?.code).toBe("write-target");
    expect(diags[1]?.line).toBe(17);
    expect(diags[1]?.message).toContain("off screen");
    expect(diags[2]?.code).toBe("write-target");
    expect(diags[2]?.line).toBe(18);
    expect(diags[2]?.message).toContain("off screen");

    const speakerparenFallback = `define character.MC {
  name = "MC"
}

override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen" }
}

scene start
  A young man (age 18) looks up.
  MC:
    (sighs)
    Fine.
end
`;
    const spDiags = diagnosticsOf(compile(speakerparenFallback));
    expect(spDiags).toHaveLength(1);
    expect(spDiags[0]?.code).toBe("write-target");
    expect(spDiags[0]?.line).toBe(9);
    expect(spDiags[0]?.message).toContain("`speakerparen`");
    expect(spDiags[0]?.message).toContain("off screen");
  });

  test("warns write-target on (write this down.) when no layout declares this", () => {
    const source = `scene start
  (write this down.)
end
`;
    const program = compile(source);
    const diags = diagnosticsOf(program);
    expect(diags).toHaveLength(1);
    expect(diags[0]?.code).toBe("write-target");
    expect(diags[0]?.message).toContain("`this`");
  });

  test("preserves TextDirective and double-paren parity in dialogue cue lookahead across raw spans in nested parens, block comments, interpolations, and depth-4 parens", () => {
    const inlineRe = new RegExp(grammar.repository.InlineDialogue.begin, "muy");
    const blockRe = new RegExp(grammar.repository.BlockDialogue.begin, "muy");
    const textDirRe = new RegExp(grammar.repository.TextDirective.match, "muy");

    const bareDirectiveInputs: readonly (readonly [string, string])[] = [
      ["(a (`(`) b: c)", "(a (`(`) b: c)"],
      ["Alice (a: (`(`)): hi", "(a: (`(`))"],
      ["(a: (`(`)): hi", "(a: (`(`))"],
      ["Alice (a: /* ( */ b): hi", "(a: /* ( */ b)"],
      ["(a: /* ( */ b): hi", "(a: /* ( */ b)"],
      ["Alice (a: (/* ( */)): hi", "(a: (/* ( */))"],
      ["Alice (a: /* ( */ b):", "(a: /* ( */ b)"],
      ['Alice (a: {x="("}): hi', '(a: {x="("})'],
      ['Alice (a: {{x="("}}): hi', '(a: {{x="("}})'],
      ['Alice (a: {x="("}):', '(a: {x="("})'],
      ["(a (b (c (d (e)))) : hi)", "(a (b (c (d (e)))) : hi)"],
      ["(a: b (c (d (e (f))))): hi", "(a: b (c (d (e (f)))))"],
      ["(a: b (c (d (e (f))))):", "(a: b (c (d (e (f)))))"],
    ];
    for (const [input, expectedDirective] of bareDirectiveInputs) {
      inlineRe.lastIndex = 0;
      blockRe.lastIndex = 0;
      expect(inlineRe.exec(input), `InlineDialogue.begin on ${input}`).toBeNull();
      expect(blockRe.exec(input), `BlockDialogue.begin on ${input}`).toBeNull();
      textDirRe.lastIndex = input.indexOf("(");
      expect(textDirRe.exec(input)?.[0], `TextDirective.match on ${input}`).toBe(expectedDirective);
    }

    const cueInputs: readonly (readonly [string, string])[] = [
      ["(outer (`)`): hi)", "(outer (`)`): "],
      ["Alice (outer (`)`): hi)", "Alice (outer (`)`): "],
      ["(outer (``)``): hi)", "(outer (``)``): "],
      ["(outer (```)```): hi)", "(outer (```)```): "],
      ["(outer (`)`): hi):", "(outer (`)`): "],
    ];
    for (const [input, expectedCue] of cueInputs) {
      inlineRe.lastIndex = 0;
      expect(inlineRe.exec(input)?.[0], `InlineDialogue.begin on ${input}`).toBe(expectedCue);
    }

    for (const input of ["((outer (`)`): hi))", '((a: {x="("})): hi']) {
      inlineRe.lastIndex = 0;
      expect(inlineRe.exec(input), `InlineDialogue.begin on ${input}`).toBeNull();
    }

    const tree = stripAnsi(
      dumpTree(
        [
          "scene s",
          "  Alice (a: /* ( */ b): hi",
          '  Alice (a: {x="("}): hi',
          "  (a (b (c (d (e)))) : hi)",
          "end",
          "",
        ].join("\n"),
      ),
    );
    expect(tree).toContain("TextDirective");
    expect(tree).not.toContain("InlineDialogue");
    expect(tree).not.toContain("BlockDialogue");
  });

  test("guide sections under Scope are updated and all WritingText.md examples compile cleanly", () => {
    const writingText = readFileSync(resolve(GUIDE, "WritingText.md"), "utf8");
    const structure = readFileSync(resolve(GUIDE, "Structure.md"), "utf8");
    const joining = readFileSync(resolve(GUIDE, "JoiningLines.md"), "utf8");
    const morphs = readFileSync(resolve(GUIDE, "PortraitMorphs.md"), "utf8");
    const layouts = readFileSync(resolve(GUIDE, "Layouts.md"), "utf8");

    expect(writingText).toContain("Bare parentheses");
    expect(writingText).toContain('prefix = "<color=blue><i>("');
    expect(writingText).toContain('prefix = "<align=center>("');
    expect(writingText).toContain("letter_pause = 0");
    expect(structure).toContain("parenthetical");
    expect(joining).toContain("bare `(text)`");
    expect(morphs).toContain("bare `(text)`");
    expect(layouts).toContain("bare `(text)`");

    const blocks = sparkdownBlocks(writingText);
    expect(blocks.length).toBeGreaterThanOrEqual(8);
    for (const block of blocks) {
      const program = compile(block);
      const problems = diagnosticsOf(program).filter(
        (d) => !d.message.includes("has no `start` scene"),
      );
      expect(problems, block).toEqual([]);
    }
  });
});
