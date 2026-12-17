import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { programContent } from "../programListing";

const URI = "inmemory:///main.sd";

const SOURCE = `scene main
  Hello.
end

define animation.fade {
  keyframes {
    (from) { opacity = 0 }
    (40%) { opacity = 0.5 }
    (to) { opacity = 1 }
  }
  timing {
    duration = 0.4
    easing = "ease-in-out"
  }
}

define style.button {
  cursor = "pointer"
  (&.secondary) { background_color = "slate_50" }
  (@hovered, @pressed) {
    background_color = "sky_50"
  }
}

define morph.blink {
  method = "bend"
  keyframes {
    (from) { eyes { state = "open" } }
    (to) { eyes { state = "closed" } }
  }
}

scene after
  Goodbye.
end
`;

function pick(p: any) {
  return {
    chunks: programContent(p.chunks),
    context: p.context,
    diagnostics: p.diagnostics,
    ui: p.ui,
  };
}

function stable(value: unknown): string {
  const walk = (v: any): any => {
    if (v && typeof v === "object") {
      if (Array.isArray(v)) return v.map(walk);
      const out: Record<string, any> = {};
      for (const k of Object.keys(v).sort()) out[k] = walk(v[k]);
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

const file = (text: string, version: number) => ({
  uri: URI,
  type: "script",
  name: "main",
  ext: "sd",
  text,
  version,
  languageId: "sparkdown",
});

function coldCompile(text: string) {
  const c = new SparkdownCompiler();
  c.configure({ files: [file(text, 1)] } as any);
  return pick(c.compile({ textDocument: { uri: URI } }).program);
}

function posAt(text: string, offset: number) {
  const before = text.slice(0, offset);
  const line = before.split("\n").length - 1;
  return { line, character: offset - (before.lastIndexOf("\n") + 1) };
}

const EDITS = [
  { name: "after a keyframe position", after: "(from) { opacity = 0 }" },
  { name: "after a style selector block", after: '(&.secondary) { background_color = "slate_50" }' },
  { name: "after a morph container", after: '(from) { eyes { state = "open" } }' },
  { name: "inside a multi-line block", after: "    duration = 0.4" },
];

function diagnostics(program: ReturnType<typeof pick>) {
  return (program.diagnostics as any)?.[URI] ?? [];
}

describe("typing and deleting a `}` in a brace body", () => {
  it.each(EDITS)("$name", ({ after }) => {
    const c = new SparkdownCompiler();
    c.configure({ files: [file(SOURCE, 1)] } as any);
    c.compile({ textDocument: { uri: URI } });

    const offset = SOURCE.indexOf(after) + after.length;
    expect(offset).toBeGreaterThan(after.length - 1);
    const typed = SOURCE.slice(0, offset) + "}" + SOURCE.slice(offset);

    const at = posAt(SOURCE, offset);
    c.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: at, end: at }, text: "}" }],
    });
    const afterTyping = pick(c.compile({ textDocument: { uri: URI } }).program);
    const coldTyped = coldCompile(typed);
    expect(stable(afterTyping)).toBe(stable(coldTyped));
    expect(diagnostics(coldTyped)).not.toEqual(diagnostics(coldCompile(SOURCE)));

    const end = { line: at.line, character: at.character + 1 };
    c.updateDocument({
      textDocument: { uri: URI, version: 3 },
      contentChanges: [{ range: { start: at, end }, text: "" }],
    });
    const afterDeleting = pick(c.compile({ textDocument: { uri: URI } }).program);
    expect(stable(afterDeleting)).toBe(stable(coldCompile(SOURCE)));
  });
});
