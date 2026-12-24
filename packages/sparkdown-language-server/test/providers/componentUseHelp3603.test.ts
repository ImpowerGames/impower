import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { completeAt } from "./braceCompletionHarness";
import { compileProject } from "./completionHarness";

const COMPONENTS = `component feed {
  stream { template.dialogue { text } }
}

component thread {
  feed.inner
}

component tile {
  box { slot }
}

component pair {
  stream { template.dialogue { text } }
  box
}
`;

const inLayout = (use: string) => `${COMPONENTS}
layout phone {
  ${use}
}
`;

const program = compileProject(inLayout("tile"));

const STREAM_ONLY = ["advance", "pause", "replace", "carry", "stack"];

const labels = (use: string, trigger: string) =>
  completeAt(inLayout(use), program, trigger).map((item) => String(item.label));

let version = 0;

const hoverAt = async (text: string, needle: string): Promise<string | undefined> => {
  const uri = `file:///use${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const position = document.positionAt(text.lastIndexOf(needle) + 1);
  const hover = await getHover(document, documents.tree(uri), documents.annotations(uri), program, undefined, position);
  return (hover?.contents as { value: string } | undefined)?.value;
};

describe("a component's use has the help of its outer element (I-3603)", () => {
  test.each(["feed", "feed.wide", "thread"])("`%s`, around a stream, is offered the stream's props after `#`", (use) => {
    expect(labels(`${use} #|`, "#")).toEqual(labels("stream #|", "#"));
    expect(labels(`${use} #|`, "#")).toEqual(expect.arrayContaining(STREAM_ONLY));
  });

  test.each(["tile", "tile.wide", "pair"])("`%s` is offered the props any element takes after `#`", (use) => {
    expect(labels(`${use} #|`, "#")).toEqual(labels("box #|", "#"));
    expect(labels(`${use} #|`, "#").filter((label) => STREAM_ONLY.includes(label))).toEqual([]);
    expect(labels(`${use} #|`, "#")).toEqual(expect.arrayContaining(["background_color", "clear", "variant"]));
  });

  test("the events are the outer element's after `@`", () => {
    expect(labels("tile @|", "@")).toEqual(labels("box @|", "@"));
    expect(labels("feed @|", "@")).toEqual(labels("stream @|", "@"));
    expect(labels("tile @|", "@").length).toBeGreaterThan(0);
  });

  test.each(["advance=auto", "clear"])("the hover of `#%s` is the outer element's", async (prop) => {
    const name = prop.split("=")[0]!;
    const help = (use: string) => hoverAt(inLayout(`${use} #${prop}`), name);
    expect(await help("feed")).toBeTruthy();
    expect(await help("feed")).toBe(await help("stream"));
    expect(await help("thread.wide")).toBe(await help("stream"));
    expect(await help("tile")).toBe(await help("box"));
    expect(await help("tile")).not.toBe(await help("feed"));
  });

  test("the hover of an event is the same on the use as on the element", async () => {
    const help = (use: string) => hoverAt(inLayout(`${use} @click={ print(1) }`), "click");
    expect(await help("tile")).toEqual(await help("box"));
  });
});
