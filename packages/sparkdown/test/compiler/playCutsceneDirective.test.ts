import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import type { File } from "../../src/compiler/types/programTypes";
import { coded, isCoded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

const URI = "file://proj/main.sd";

const asset = (type: string, name: string, ext: string): File => ({
  uri: `file://proj/${name}.${ext}`,
  type,
  name,
  ext,
  src: `/file:/proj/${name}.${ext}?v=1`,
});

const ASSETS: File[] = [
  asset("video", "intro", "webm"),
  asset("image", "bunny", "png"),
  asset("audio", "theme", "mp3"),
];

function diagnosticsFor(source: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
      ...ASSETS,
    ],
  });
  const result = compiler.compile({ textDocument: { uri: URI } });
  const out: string[] = [];
  for (const docDiagnostics of Object.values(result.program.diagnostics ?? {})) {
    for (const d of docDiagnostics) {
      out.push(reportText(d));
    }
  }
  return out;
}

const inScene = (line: string) => `scene start\n  ${line}\nend\n`;

function referencesFor(source: string, text: string) {
  const reg = new SparkdownDocumentRegistry(["references"]);
  const uri = "file:///ref.sd";
  reg.set({
    textDocument: { uri, text: source, version: 1, languageId: "sparkdown" },
  });
  const references = reg.annotations(uri)!.references;
  const out: { symbolIds?: string[]; kind?: string }[] = [];
  const cur = references.iter();
  while (cur.value) {
    if (source.slice(cur.from, cur.to).trim() === text) {
      out.push((cur.value as any).type ?? {});
    }
    cur.next();
  }
  return out;
}

describe("[[play NAME]] validation", () => {
  test.each([
    "[[play intro]]",
    "[[play intro loop]]",
    "[[play intro mute]]",
    "[[play intro using fade]]",
    "[[play intro loop mute using fade]]",
  ])("%s with a video name produces no diagnostics", (line) => {
    expect(diagnosticsFor(inScene(line))).toEqual([]);
  });

  test("an image name is reported as a video that cannot be found", () => {
    const diags = diagnosticsFor(inScene("[[play bunny]]"));
    expect(diags).toContain(coded("unresolved-name", { type: "video", name: "bunny" }));
    expect(diags.some((m) => isCoded(m, "unknown-command"))).toBe(false);
  });

  test("an unknown name is reported as a video that cannot be found", () => {
    expect(diagnosticsFor(inScene("[[play ghost]]"))).toContain(
      coded("unresolved-name", { type: "video", name: "ghost" }),
    );
  });

  test.each([
    "[[play intro bunny]]",
    "[[play intro intro]]",
    "[[play intro+bunny]]",
    "[[play intro loop bunny]]",
    "[[play intro mute loop bunny]]",
    "[[play intro using fade bunny]]",
  ])(
    "%s names more than one video and is reported",
    (line) => {
      const diags = diagnosticsFor(inScene(line));
      expect(diags.some((m) => m.startsWith(coded("not-one-video")))).toBe(true);
      expect(diags.some((m) => isUnresolved(m, "image"))).toBe(false);
    },
  );

  test("a `play` with no name is reported", () => {
    const diags = diagnosticsFor(inScene("[[play]]"));
    expect(diags.some((m) => m.startsWith(coded("not-one-video")))).toBe(true);
  });

  test("((play CHANNEL NAME)) stays the audio verb", () => {
    expect(diagnosticsFor(inScene("((play music theme))"))).toEqual([]);
  });
});

describe("[[play NAME]] references", () => {
  test("the name in the target slot resolves to video.<name>", () => {
    const refs = referencesFor(`[[play intro using fade]]\n`, "intro");
    expect(refs).toHaveLength(1);
    expect(refs[0]?.symbolIds).toEqual(["video.intro"]);
    expect(refs[0]?.kind).toBe("read");
  });

  test("the target of ((play CHANNEL NAME)) is still a channel", () => {
    const refs = referencesFor(`((play music theme))\n`, "music");
    expect(refs[0]?.symbolIds).toEqual(["channel.music"]);
  });
});
