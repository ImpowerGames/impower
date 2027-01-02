import { Text } from "@codemirror/state";
import { SparkdownCombinedAnnotator } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { sharedSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import { describe, expect, test } from "vitest";
import { getDocumentFormattingEdits } from "../../src/utils/providers/getDocumentFormattingEdits";
import { applyTextEdits, diffDirtyRange } from "../../src/utils/providers/getFormatDirtyRange";

const OPTIONS = {
  tabSize: 2,
  insertSpaces: true,
  trimTrailingWhitespace: true,
  insertFinalNewline: true,
  trimFinalNewlines: true,
};

function format(
  source: string,
  dirtyRange?: { from: number; to: number },
): string {
  const normalized = source.replace(/\r\n|\r/g, "\n");
  const tree = sharedSparkdownParser().parse(normalized);
  const doc = new SparkdownDocument("test://f.sd", "sparkdown", 1, normalized);
  const annotator = new SparkdownCombinedAnnotator();
  annotator.create(tree, Text.of(normalized.split("\n")));
  const edits = getDocumentFormattingEdits(
    doc,
    tree,
    annotator,
    OPTIONS,
    undefined,
    undefined,
    dirtyRange,
  );
  if (!edits || edits.length === 0) return normalized;
  return applyTextEdits(doc, edits);
}

const CANONICAL = format(`external host_record(v)

define character.companion {
  store trust = 5
  greet()
    print("hi")
  end
}

function tally(a, b)
  local total = a + b
  return total
end

define style.box as button {
  bg_color = "surface-2"
  corner = "md"
}

layout settings {
  column #class=root {
    text #class=title "Settings"
  }
}

layout hud {
  column.panel {
    text.heading_text "Inventory"
    row { text "a"; text "b" }
    button
      .primary
      @click={
        tally(1, 2)
      }
  }
}

define animation.fade {
  keyframes {
    (from) { opacity = 0 }
    (to) { opacity = 1 }
  }
}

scene intro
  HERO: Hello there.
  branch wave
    HERO: Waving.
  end
  done
end

type function Wrapped(t)
  return t
end

scene outro
  HERO: Goodbye.
  done
end
`);

function corruptLine(
  text: string,
  lineIndex: number,
  mutate: (line: string) => string,
): { source: string; dirtyRange: { from: number; to: number } } {
  const lines = text.split("\n");
  const before = lines.slice(0, lineIndex).join("\n");
  const from = before.length + (lineIndex > 0 ? 1 : 0);
  const original = lines[lineIndex] ?? "";
  const mutated = mutate(original);
  lines[lineIndex] = mutated;
  return {
    source: lines.join("\n"),
    dirtyRange: { from, to: from + mutated.length },
  };
}

const CORRUPTIONS: { label: string; lineMatch: RegExp; mutate: (l: string) => string }[] = [
  { label: "scene-body dialogue (extra indent)", lineMatch: /HERO: Hello/, mutate: (l) => "      " + l.trim() },
  { label: "scene-body dialogue (bad spacing)", lineMatch: /Goodbye/, mutate: (l) => l.replace(":", "  :  ") },
  { label: "branch body (under-indent)", lineMatch: /Waving/, mutate: (l) => l.trim() },
  { label: "function body (expr spacing)", lineMatch: /local total/, mutate: (l) => l.replace(/\s*\+\s*/, "+") },
  { label: "define store prop (spacing)", lineMatch: /store trust/, mutate: (l) => l.replace(/\s*=\s*/, "=") },
  { label: "define method body (extra indent)", lineMatch: /print\("hi"\)/, mutate: (l) => "        " + l.trim() },
  { label: "top-level external (bad spacing)", lineMatch: /external host_record/, mutate: (l) => l.replace("(", " ( ") },
  { label: "type function body (under-indent)", lineMatch: /return t$/, mutate: (l) => l.trim() },
  { label: "style prop (under-indent)", lineMatch: /bg_color/, mutate: (l) => l.trim() },
  { label: "layout element (bad attr spacing)", lineMatch: /#class=title/, mutate: (l) => l.replace("=", " = ") },
];

const BRACE_CORRUPTIONS: typeof CORRUPTIONS = [
  { label: "line in a layout block (extra indent)", lineMatch: /text\.heading_text "Inventory"/, mutate: (l) => "          " + l.trim() },
  { label: "one-line layout block (tight)", lineMatch: /row \{ text "a"/, mutate: (l) => l.replace("{ ", "{").replace("; ", ";").replace(" }", "}") },
  { label: "continuation line (under-indent)", lineMatch: /^\s*\.primary$/, mutate: (l) => l.trim() },
  { label: "multi-line closure body (under-indent)", lineMatch: /tally\(1, 2\)/, mutate: (l) => l.trim() },
  { label: "keyframe block (tight)", lineMatch: /\(from\) \{ opacity/, mutate: (l) => l.replace(" { ", "{").replace(" }", "}") },
];
CORRUPTIONS.push(...BRACE_CORRUPTIONS);

describe("a full format repairs a brace body", () => {
  const lines = CANONICAL.split("\n");
  for (const c of BRACE_CORRUPTIONS) {
    test(c.label, () => {
      const lineIndex = lines.findIndex((l) => c.lineMatch.test(l));
      expect(lineIndex).toBeGreaterThanOrEqual(0);
      const { source } = corruptLine(CANONICAL, lineIndex, c.mutate);
      expect(source).not.toBe(CANONICAL);
      expect(format(source)).toBe(CANONICAL);
    });
  }
});

describe("delta format ≡ full format", () => {
  const lines = CANONICAL.split("\n");
  for (const c of CORRUPTIONS) {
    test(c.label, () => {
      const lineIndex = lines.findIndex((l) => c.lineMatch.test(l));
      expect(lineIndex, `fixture line for "${c.label}"`).toBeGreaterThanOrEqual(
        0,
      );
      const { source, dirtyRange } = corruptLine(CANONICAL, lineIndex, c.mutate);
      const full = format(source);
      const delta = format(source, dirtyRange);
      expect(delta).toBe(full);
    });
  }

  test("a clean (already-formatted) doc yields no delta edits", () => {
    const delta = format(CANONICAL, { from: 0, to: CANONICAL.length });
    expect(delta).toBe(CANONICAL);
  });
});

describe("diff-driven dirty range ≡ full format", () => {
  const lines = CANONICAL.split("\n");
  for (const c of CORRUPTIONS) {
    test(c.label, () => {
      const lineIndex = lines.findIndex((l) => c.lineMatch.test(l));
      const { source } = corruptLine(CANONICAL, lineIndex, c.mutate);
      const dirty = diffDirtyRange(CANONICAL, source);
      expect(dirty).not.toBeNull();
      const full = format(source);
      const delta = format(source, dirty!);
      expect(delta).toBe(full);
    });
  }
});

describe("diff-driven dirty range ≡ full format, for an edit that moves a line", () => {
  const MOVED: { label: string; lineMatch: RegExp }[] = [
    { label: "a function's first line behind its header", lineMatch: /local total/ },
    { label: "a function's end behind its last line", lineMatch: /^end$/ },
    { label: "a method's end behind its last line", lineMatch: /^  end$/ },
    { label: "a layout element's brace behind its last line", lineMatch: /^  }$/ },
    { label: "a define's brace behind its last line", lineMatch: /^}$/ },
    { label: "a keyframe behind its brace", lineMatch: /\(from\) \{ opacity/ },
    { label: "a style's first line behind its brace", lineMatch: /bg_color/ },
  ];
  for (const { label, lineMatch } of MOVED) {
    test(label, () => {
      const lines = CANONICAL.split("\n");
      const at = lines.findIndex((line) => lineMatch.test(line));
      expect(at).toBeGreaterThan(0);
      lines.splice(at - 1, 2, `${lines[at - 1]} ${lines[at]!.trimStart()}`);
      const source = lines.join("\n");
      const full = format(source);
      expect(full).toBe(CANONICAL);
      expect(format(source, diffDirtyRange(CANONICAL, source)!)).toBe(full);
    });
  }
});

describe("diffDirtyRange", () => {
  test("identical texts → null", () => {
    expect(diffDirtyRange("abc", "abc")).toBeNull();
  });
  test("isolates a mid-string change", () => {
    expect(diffDirtyRange("hello world", "hello brave world")).toEqual({
      from: 6,
      to: 12,
    });
  });
  test("pure insertion at end", () => {
    expect(diffDirtyRange("abc", "abcdef")).toEqual({ from: 3, to: 6 });
  });
  test("pure deletion", () => {
    expect(diffDirtyRange("abcdef", "abef")).toEqual({ from: 2, to: 2 });
  });
});
