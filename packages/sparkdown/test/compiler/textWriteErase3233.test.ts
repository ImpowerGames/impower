import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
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

describe("text directives (write TARGET text) and (erase TARGET) compiler & guide (#3233)", () => {
  test("parses (write TARGET text) and (erase TARGET) as TextDirective in story text, and leaves escaped, raw, unclosed and choice parens literal", () => {
    const alone = stripAnsi(dumpTree("scene s\n  (write location Beach)\n  (erase day)\nend\n"));
    expect(alone).toContain("TextDirective");
    expect(alone).toContain("AssetCommandControl");
    expect(alone).toContain("AssetCommandTarget");

    const inline = stripAnsi(dumpTree("scene s\n  Hello (write location Beach) world (erase day).\nend\n"));
    expect(inline).toContain("TextDirective");

    const dialogue = stripAnsi(dumpTree("scene s\n  MC:\n    (write location Beach)\n    Hello.\n    (erase day)\nend\n"));
    expect(dialogue).toContain("TextDirective");

    const afterBreak = stripAnsi(dumpTree("scene s\n  Before > (write location Beach) After > (erase day)\nend\n"));
    expect(afterBreak).toContain("TextDirective");

    const nested = stripAnsi(dumpTree("scene s\n  (write location Beach (sunny (warm)))\nend\n"));
    expect(nested).toContain("TextDirective [10..47]");
    expect(nested).toContain('TextDirectiveEndMark [46..47]: ")"');

    const escaped = stripAnsi(dumpTree("scene s\n  \\(write location Beach\\)\nend\n"));
    expect(escaped).not.toContain("TextDirective");

    const raw = stripAnsi(dumpTree("scene s\n  `(write location Beach)`\nend\n"));
    expect(raw).not.toContain("TextDirective");

    const unclosed = stripAnsi(dumpTree("scene s\n  (write location Beach\nend\n"));
    expect(unclosed).not.toContain("TextDirective");

    const bareParen = stripAnsi(dumpTree("scene s\n  (whispering)\nend\n"));
    expect(bareParen).toContain("TextDirective");
    expect(bareParen).not.toContain("ParentheticalLine");
    expect(bareParen).not.toContain("AssetCommandControl");

    const choiceLabel = stripAnsi(
      dumpTree(
        "scene s\n  choose\n    + [(write location Beach)]\n      Hi.\n    + (write location Start) [(write location Inner)] (write location Tail)\n      Hi.\n  end\nend\n",
      ),
    );
    expect(choiceLabel).not.toContain("TextDirective");

    const colonInBody = stripAnsi(dumpTree("scene s\n  (write location Score: *bold* {score})\nend\n"));
    expect(colonInBody).toContain("TextDirective");
    expect(colonInBody).not.toContain("InlineDialogue");
    expect(colonInBody).not.toContain("BlockDialogue");

    const midLineColon = stripAnsi(
      dumpTree(
        "scene s\n  Alice (write location Score: 42)\n  [[show a]] (write location Score: 42)\n  ((play music)) (write location Score: 42)\nend\n",
      ),
    );
    expect(midLineColon).not.toContain("InlineDialogue");
    expect(midLineColon).not.toContain("BlockDialogue");
    expect(midLineColon.match(/TextDirective \[/g)).toHaveLength(3);

    const beforeInlineSpeaker = stripAnsi(dumpTree("scene s\n  (write location Beach) MC: Hi!\nend\n"));
    expect(beforeInlineSpeaker).toContain("TextDirective");
    expect(beforeInlineSpeaker).toContain("InlineDialogue");
    expect(beforeInlineSpeaker).toContain("DialogueCharacterName");

    const beforeBlockSpeaker = stripAnsi(dumpTree("scene s\n  (write location Beach) MC:\n    Hi!\nend\n"));
    expect(beforeBlockSpeaker).toContain("TextDirective");
    expect(beforeBlockSpeaker).toContain("BlockDialogue");
    expect(beforeBlockSpeaker).toContain("DialogueCharacterName");

    const colonMistakes = stripAnsi(
      dumpTree("scene s\n  (write location: Beach)\n  (write: location Beach)\n  (erase: location)\nend\n"),
    );
    expect(colonMistakes).not.toContain("InlineDialogue");
    expect(colonMistakes).not.toContain("BlockDialogue");

    const spanStaysConsistent = stripAnsi(dumpTree("scene s\n  *a (write location b*) c\nend\n"));
    expect(spanStaysConsistent).toContain("Bold [10..31]");
    expect(spanStaysConsistent).not.toContain("TextDirective");

    const eraseAssetCommands = stripAnsi(dumpTree("scene s\n  [[erase foo]]\n  ((erase foo))\nend\n"));
    expect(eraseAssetCommands).not.toContain("AssetCommandControl");
    expect(eraseAssetCommands).not.toContain("TextDirective");
    const eraseAssetDiags = diagnosticsOf(compile("scene start\n  [[erase foo]]\n  ((erase foo))\nend\n"));
    expect(eraseAssetDiags.some((d) => d.message.includes("Unrecognized"))).toBe(false);

    const doubleBacktickRaw = stripAnsi(dumpTree("scene s\n  (write location ``a)b``)\nend\n"));
    expect(doubleBacktickRaw).toContain("TextDirective [10..34]");
    expect(doubleBacktickRaw).toContain('TextDirectiveEndMark [33..34]: ")"');

    const tripleAndUnclosedRaw = stripAnsi(
      dumpTree("scene s\n  (write location ```a)b```)\n  (write location `unclosed)\nend\n"),
    );
    expect(tripleAndUnclosedRaw).toContain("TextDirective [10..36]");
    expect(tripleAndUnclosedRaw).toContain('TextDirectiveEndMark [35..36]: ")"');
    expect(tripleAndUnclosedRaw).toContain("TextDirective [39..65]");
    expect(tripleAndUnclosedRaw).toContain('TextDirectiveEndMark [64..65]: ")"');

    const speakerParentheticalWrite = stripAnsi(
      dumpTree("scene s\n  Alice (write a note): Hello!\nend\n"),
    );
    expect(speakerParentheticalWrite).toContain("InlineDialogue");
    expect(speakerParentheticalWrite).toContain("DialogueCharacterName");
    expect(speakerParentheticalWrite).toContain("DialogueCharacterParenthetical");

    const quotedParenInInterp = stripAnsi(
      dumpTree('scene s\n  (write location {greet("a)")})\n  (write location {x == ")" and "y" or "z"})\nend\n'),
    );
    expect(quotedParenInInterp).toContain("TextDirective [10..40]");
    expect(quotedParenInInterp).toContain('TextDirectiveEndMark [39..40]: ")"');
    expect(quotedParenInInterp).toContain("TextDirective [43..85]");
    expect(quotedParenInInterp).toContain('TextDirectiveEndMark [84..85]: ")"');

    const doubleParenWrite = stripAnsi(dumpTree("scene s\n  ((write location hi))\n  ((write location hi)\nend\n"));
    expect(doubleParenWrite).toContain("AudioCommand");
    expect(doubleParenWrite).not.toContain("TextDirective");
  });

  test("warns on unknown targets with write-target hints, accepts multi-file layouts, and warns on empty write naming erase", () => {
    const source = `layout hud {
  location { text }
  text.clock
}

scene start
  (write locaton Beach)
  (write clock 12:00)
  (write hud.location Beach)
  (write this down.)
  (write location)
  (erase locaton)
  (erase location oops)
  (write location: Beach)
  (write: location Beach)
  (erase: location)
  (write location Beach)
  (erase location)
end
`;
    const diags = diagnosticsOf(compile(source));
    expect(diags.some((d) => d.code === "write-target" && d.message.includes("Did you mean `location`?"))).toBe(true);
    expect(diags.some((d) => d.code === "write-target" && d.message.includes("`text.clock`"))).toBe(true);
    expect(diags.some((d) => d.code === "write-target" && d.message.includes("write to `location`"))).toBe(true);
    expect(diags.some((d) => d.code === "write-target" && d.message.includes("`this`"))).toBe(true);
    expect(diags.some((d) => d.code === "write-target" && d.message.includes("(erase location)"))).toBe(true);
    expect(diags.some((d) => d.code === "write-target" && d.message.includes("takes no text after `location`"))).toBe(true);
    expect(diags.some((d) => d.code === "write-target" && d.message.includes("`location:`"))).toBe(true);
    expect(diags.some((d) => d.message.includes("Cannot find character named"))).toBe(false);
    expect(diags.filter((d) => d.code === "write-target")).toHaveLength(8);
    expect(diags.every((d) => d.code === "write-target")).toBe(true);

    const multi = compile({
      [URI]: "scene start\n  (write location Beach)\n  (erase location)\nend\n",
      "file:///proj/hud.sd": "layout hud {\n  location { text }\n}\n",
    });
    expect(diagnosticsOf(multi)).toEqual([]);

    const cueLead = compile(
      'store score = 42\ndefine character.mc {\n  name = "MC"\n}\nlayout hud {\n  banner { text }\n}\nscene start\n  (write banner Score: 42)\n  (write banner Score: {score}) MC: Hi!\n  (write banner Block: {score}) MC:\n    Block reply.\nend\n',
    );
    expect(diagnosticsOf(cueLead)).toEqual([]);

    const undeclaredCueBold = compile(
      'define character.mc {\n  name = "MC"\n}\nlayout hud {\n  location { text }\n}\nscene start\n  (write locaton *Beach*) MC: Hi!\nend\n',
    );
    expect(diagnosticsOf(undeclaredCueBold).some((d) => d.code === "write-target")).toBe(true);

    const parenColonTree = stripAnsi(
      dumpTree(
        'layout hud {\n  banner { text }\n}\nscene start\n  Alice (write banner (a) b: c)\n  Alice (write banner Score:) foo: bar\n  Alice (write a note): Hello!\n  Alice (write (a) note): Hello!\nend\n',
      ),
    );
    expect(parenColonTree.match(/\bAssetCommandControl\b/g)).toHaveLength(2);
    expect(parenColonTree.match(/\bTextDirective\b/g)).toHaveLength(2);
    expect(parenColonTree.match(/\bInlineDialogue\b/g)).toHaveLength(2);
  });

  test("guide chapter 'Writing Text to the Screen' is listed, linked from Screens.md, and all examples compile cleanly", () => {
    const readme = readFileSync(resolve(GUIDE, "README.md"), "utf8");
    const screens = readFileSync(resolve(GUIDE, "Screens.md"), "utf8");
    const chapter = readFileSync(resolve(GUIDE, "WritingText.md"), "utf8");

    expect(chapter).toContain("# 25. Writing Text to the Screen");
    expect(chapter).toContain("(write ");
    expect(chapter).toContain("(erase ");
    expect(chapter).toContain("#clear");
    expect(chapter).toContain('"{');
    expect(readme).toContain("[Writing Text to the Screen](./WritingText.md)");
    expect(screens).toContain("./WritingText.md");

    const blocks = sparkdownBlocks(chapter);
    expect(blocks.length).toBeGreaterThanOrEqual(4);
    for (const block of blocks) {
      const program = compile(block);
      const problems = diagnosticsOf(program).filter(
        (d) => !d.message.includes("has no `start` scene"),
      );
      expect(problems, block).toEqual([]);
    }
  });
});
