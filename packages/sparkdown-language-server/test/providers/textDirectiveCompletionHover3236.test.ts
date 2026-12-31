import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

let version = 0;

const hoverAt = async (text: string, needle: string, from = 0, offsetInNeedle = 1) => {
  const uri = `file:///text-directive-${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [{ uri, type: "script", name: "main", ext: "sd", text, version, languageId: "sparkdown" }] as never,
  });
  const program = compiler.compile({ textDocument: { uri } } as never).program;
  const document = documents.get(uri)!;
  const idx = text.indexOf(needle, from);
  if (idx < 0) {
    throw new Error(`needle not found: ${needle}`);
  }
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    program,
    undefined,
    document.positionAt(idx + offsetInNeedle),
  );
  if (!hover) {
    return null;
  }
  return {
    value: (hover.contents as { value: string }).value,
    marked: hover.range ? document.getText(hover.range) : "",
  };
};

const COMPLETION_SOURCE = (line: string) => `layout hud {
  location { text }
  day { text }
  badge_box.only_class { text }
}

layout sidebar {
  location { text }
  status { text }
}

scene start
  [[open hud]]
  ${line}
end
`;

const completeLine = (line: string) => {
  const source = COMPLETION_SOURCE(line);
  return complete(source, { program: compileProject(source.replace("@1", "")) });
};

describe("text directive completion (I-3236)", { timeout: 60_000 }, () => {
  it.each([
    ["closed (write )", "(write @1)"],
    ["unclosed (write ", "(write @1"],
    ["partial target in (write loc)", "(write loc@1)"],
    ["partial target in unclosed (write loc", "(write loc@1"],
    ["closed (erase )", "(erase @1)"],
    ["unclosed (erase ", "(erase @1"],
    ["partial target in (erase da)", "(erase da@1)"],
    ["mid-sentence (write ", "Welcome to (write @1"],
  ])("offers every declared element once with its layout for %s", (_label, line) => {
    const at = completeLine(line);
    expect(at.labels).toEqual(expect.arrayContaining(["location", "day", "badge_box", "status"]));
    expect(at.labels.filter((label) => label === "location")).toHaveLength(1);
    expect(at.labels).not.toContain("only_class");
    expect(at.labels.some((label) => label.startsWith("$"))).toBe(false);
    expect(at.labels.indexOf("location")).toBeLessThan(at.labels.indexOf("background"));
    expect(at.detail("day")).toContain("hud");
    expect(at.detail("status")).toContain("sidebar");
    expect(at.detail("location")).toContain("hud");
    expect(at.detail("location")).toContain("sidebar");
    const locationItem = at.items.find((item) => item.label === "location");
    expect(locationItem?.insertText ?? locationItem?.label).toBe("location");
  });

  it.each([
    ["escaped \\(write ", "\\(write @1"],
    ["escaped \\(erase ", "\\(erase @1"],
    ["inside a backtick span `(write `", "`(write @1`"],
    ["inside a closed backtick span `(write )`", "`(write @1)`"],
    ["inside a backtick span `(erase `", "`(erase @1`"],
    ["inside a directive's text", "(write location @1)"],
    ["inside an unclosed directive's text", "(write location @1"],
    ["inside an audio directive ((write ", "((write @1"],
    ["inside an inline comment", "Hello // (write @1"],
  ])("offers no element list for %s", (_label, line) => {
    const at = completeLine(line);
    expect(at.labels).not.toContain("location");
    expect(at.labels).not.toContain("day");
    expect(at.labels).not.toContain("status");
  });
});

describe("text directive and typewriter hover (I-3236)", { timeout: 60_000 }, () => {
  it("explains write and erase on hover", async () => {
    const text = `layout hud {
  location { text }
  day { text }
}

scene start
  (write location Beach)
  (erase day)
end
`;
    const writeHover = await hoverAt(text, "write location", 0, 2);
    expect(writeHover?.marked).toBe("write");
    expect(writeHover?.value).toContain("no click");
    expect(writeHover?.value.toLowerCase()).toContain("typewriter");

    const eraseHover = await hoverAt(text, "erase day", 0, 2);
    expect(eraseHover?.marked).toBe("erase");
    expect(eraseHover?.value).toContain("no click");
    expect(eraseHover?.value.toLowerCase()).toContain("typewriter");
  });

  it("names the declaring layout when hovering a text directive target", async () => {
    const text = `layout hud {
  location { text }
  day { text }
}

scene start
  (write location Beach)
  (erase day)
end
`;
    const locHover = await hoverAt(text, "location Beach", 0, 2);
    expect(locHover?.marked).toBe("location");
    expect(locHover?.value).toContain("hud");

    const dayHover = await hoverAt(text, "day)", 0, 1);
    expect(dayHover?.marked).toBe("day");
    expect(dayHover?.value).toContain("hud");
  });

  it("explains a bare (text) when no layout declares the fallback element", async () => {
    const text = `scene start
  (Not that she would care.)
end
`;
    const hover = await hoverAt(text, "Not that", 0, 2);
    expect(hover?.marked).toBe("(Not that she would care.)");
    expect(hover?.value).toContain("parenthetical");
    expect(hover?.value).toContain("typed where written");
  });

  it("explains a bare (text) when a layout declares the fallback element", async () => {
    const text = `layout hud {
  parenthetical #clear { text }
}

scene start
  (sighs)
end
`;
    const hover = await hoverAt(text, "sighs", 0, 2);
    expect(hover?.marked).toBe("(sighs)");
    expect(hover?.value).toContain("parenthetical");
    expect(hover?.value).toContain("written to");
    expect(hover?.value).toContain("hud");
  });

  it("falls back to bare (text) hover when a write or erase target is undeclared", async () => {
    const text = `scene start
  (write nope Hi)
  (erase nope)
end
`;
    const writeHover = await hoverAt(text, "write nope", 0, 2);
    expect(writeHover?.marked).toBe("(write nope Hi)");
    expect(writeHover?.value).toContain("parenthetical");
    expect(writeHover?.value).toContain("typed where written");

    const eraseHover = await hoverAt(text, "erase nope", 0, 2);
    expect(eraseHover?.marked).toBe("(erase nope)");
    expect(eraseHover?.value).toContain("parenthetical");
    expect(eraseHover?.value).toContain("typed where written");
  });

  it("explains a cue parenthetical when its text_cue element is declared and when it is not", async () => {
    const declaredText = `define character.bunny {
  name = "BUNNY"
}

scene start
  BUNNY (whispering): Hello?
end
`;
    const declaredHover = await hoverAt(declaredText, "whispering", 0, 2);
    expect(declaredHover?.marked).toBe("(whispering)");
    expect(declaredHover?.value).toContain("text_cue");
    expect(declaredHover?.value).toContain("speakerparen");
    expect(declaredHover?.value).toContain("written to");

    const undeclaredText = `define character.bunny {
  name = "BUNNY"
}

override config.interpreter {
  fallbacks = { text_cue = "aside" }
}

scene start
  BUNNY (whispering): Hello?
end
`;
    const undeclaredHover = await hoverAt(undeclaredText, "whispering", 0, 2);
    expect(undeclaredHover?.marked).toBe("(whispering)");
    expect(undeclaredHover?.value).toContain("text_cue");
    expect(undeclaredHover?.value).toContain("aside");
    expect(undeclaredHover?.value).toContain("typed where written");
  });

  it("treats explicit empty fallbacks.text and fallbacks.text_cue as typed where written", async () => {
    const text = `define character.bunny {
  name = "BUNNY"
}

override config.interpreter {
  fallbacks = { text = "", text_cue = "" }
}

layout hud {
  parenthetical { text }
}

scene start
  BUNNY (whispering): (sighs)
end
`;
    const cueHover = await hoverAt(text, "whispering", 0, 2);
    expect(cueHover?.marked).toBe("(whispering)");
    expect(cueHover?.value).toContain("fallbacks.text_cue` is empty");
    expect(cueHover?.value).toContain("typed where written");
    expect(cueHover?.value).not.toContain("speakerparen");

    const bareHover = await hoverAt(text, "sighs", 0, 2);
    expect(bareHover?.marked).toBe("(sighs)");
    expect(bareHover?.value).toContain("fallbacks.text` is empty");
    expect(bareHover?.value).toContain("typed where written");
    expect(bareHover?.value).not.toContain("parenthetical");
  });

  it("follows a customized fallbacks.text to its declaring layout", async () => {
    const text = `override config.interpreter {
  fallbacks = { text = "speakerparen" }
}

scene start
  (sighs)
end
`;
    const hover = await hoverAt(text, "sighs", 0, 2);
    expect(hover?.marked).toBe("(sighs)");
    expect(hover?.value).toContain("speakerparen");
    expect(hover?.value).toContain("written to");
    expect(hover?.value).toContain("dialogue");
  });

  it("explains text and text_cue in a fallbacks table", async () => {
    const text = `override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "parenthetical", text_cue = "speakerparen" }
}
`;
    const textHover = await hoverAt(text, 'text = "parenthetical"', 0, 1);
    expect(textHover?.marked).toBe("text");
    expect(textHover?.value).toContain("parenthetical");
    expect(textHover?.value).toContain("(text)");

    const cueHover = await hoverAt(text, 'text_cue = "speakerparen"', 0, 2);
    expect(cueHover?.marked).toBe("text_cue");
    expect(cueHover?.value).toContain("speakerparen");
  });

  it("explains prefix and suffix in a typewriter", async () => {
    const text = `override typewriter.parenthetical {
  prefix = "<color=blue><i>("
  suffix = ")</i></color>"
}
`;
    const prefixHover = await hoverAt(text, "prefix =", 0, 2);
    expect(prefixHover?.marked).toBe("prefix");
    expect(prefixHover?.value.toLowerCase()).toContain("before");

    const suffixHover = await hoverAt(text, "suffix =", 0, 2);
    expect(suffixHover?.marked).toBe("suffix");
    expect(suffixHover?.value.toLowerCase()).toContain("after");
  });
});
