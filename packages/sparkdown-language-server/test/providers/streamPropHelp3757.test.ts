import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { accept, completeAt } from "./braceCompletionHarness";
import { compileProject } from "./completionHarness";
import { propOutsideStream } from "@impower/sparkdown/src/compiler/syntax";
import { messageText } from "@impower/sparkdown/test/reportText";

const PROPS = {
  advance:
    "Whether each line waits for a click or follows the one before it. `click`, the built-in value, waits at each line. With `auto`, each line follows the one before it, and the stream waits for a click at the last line before the story leaves it and at any line that ends with `>`.",
  pause:
    "With `#advance=auto`, how long after a line finishes typing the next one starts, as a time such as `0.6s` or `600ms`. The built-in value is `0.4s`.",
  replace:
    "With `#replace=run`, each new run replaces the entries of the runs before it: the leaving entries play their `@hide` while the carried ones move to their new place and the next line's entry arrives. With `#swap=wait`, the new page comes once the old entries are gone. Without `#replace`, the stream adds to what it holds. A run is every line the stream shows from one point where the story waits for the player to the next.",
  carry:
    "How many of the newest entries stay through a replace and through `[[clear NAME]]`, as a count such as `1`. A kept entry is `@carried`. The built-in value is `0`.",
  stack:
    "`top`, the built-in value, fills the stream from its top. With `bottom`, each line arrives at the bottom of the stream and the entries before it move up.",
  clear:
    "With `#clear`, the stream empties when the story shows a line it has no template for, and at a beat with no words. Without it, the stream keeps its entries until `[[clear NAME]]`, `[[close NAME]]` or a replace. A value in `{ }`, such as `#clear={flag}`, is read when that line shows: `true` empties the stream, and `false` or nil keeps its entries.",
};

const NAMES = Object.keys(PROPS);

const STREAM_ONLY = NAMES.filter((name) => name !== "clear");

const WRITTEN = {
  advance: "#advance=auto",
  pause: "#pause=0.6s",
  replace: "#replace=run",
  carry: "#carry=1",
  stack: "#stack=bottom",
};

let version = 0;

const hoverAt = async (text: string, needle: string) => {
  const uri = `file:///stream${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const at = text.indexOf(needle);
  expect(at).toBeGreaterThan(-1);
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    undefined,
    undefined,
    document.positionAt(at + 1),
  );
  return hover
    ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) }
    : null;
};

const inLayout = (head: string) => `layout phone {\n  handset {\n    ${head}\n  }\n}\n`;

const inOwner = (owner: string, head: string) => inLayout(`${owner} {\n      ${head}\n    }`);

const labels = (source: string, trigger?: string) =>
  completeAt(source, undefined, trigger).map((item) => String(item.label));

describe("`stream` as a define kind has no help of its own (I-3758)", () => {
  const program = compileProject(`${inLayout("stream { template #kind=dialogue { text } }")}\nscene start\n  Hello.\nend\n`);
  const block = (kind: string, field: string) => `define ${kind}.phone {\n  ${field}\n}\n`;
  const offered = (source: string) => completeAt(source, program).map((item) => String(item.label));

  test.each(["|", "a|", "st|"])("no setting is offered at `%s` between its braces", (typed) => {
    expect(offered(block("stream", typed)).filter((label) => NAMES.includes(label))).toEqual([]);
  });

  test.each(["advance", "stack", "clear"])("no value is offered after `%s =`", (setting) => {
    const values = ["click", "auto", "never", "run", "top", "bottom"];
    expect(offered(block("stream", `${setting} = |`)).filter((label) => values.includes(label))).toEqual([]);
  });

  test("it is offered neither after `define` nor at the top level", () => {
    const kinds = offered("define |\n");
    expect(kinds).toContain("theme");
    expect(kinds).not.toContain("stream");
    expect(offered("str|\n")).not.toContain("stream");
  });

  test("its name and its fields have the hover any unknown kind's have", async () => {
    const source = (kind: string) => block(kind, 'advance = "auto"');
    for (const needle of ["phone", "advance"]) {
      expect(await hoverAt(source("stream"), needle)).toEqual(await hoverAt(source("ledger"), needle));
    }
    expect(await hoverAt(source("stream"), "stream")).toBeNull();
  });
});

describe("a stream's props in the editor (I-3757)", () => {
  test.each([
    "stream #|",
    "stream.thread #|",
    "stream.thread #| {\n      template.bubble #kind=dialogue { text }\n    }",
    "stream.thread #advance=auto #| { template #kind=dialogue { text } }",
  ])("the six props are offered ahead of the others, described: %s", (head) => {
    const source = inLayout(head);
    const items = completeAt(source, undefined, "#");
    expect(items.slice(0, 6).map((item) => item.label)).toEqual(NAMES);
    expect(items.filter((item) => item.label === "clear")).toHaveLength(1);
    expect([...items].sort((a, b) => (a.sortText! < b.sortText! ? -1 : 1)).slice(0, 6).map((item) => item.label)).toEqual(
      NAMES,
    );
    expect(items.slice(0, 6).map((item) => (item.documentation as { value: string }).value)).toEqual(
      Object.values(PROPS),
    );
    expect(items.map((item) => item.label)).toContain("background_color");
    expect(accept(source, items[0]!).text).toBe(source.replace("#|", "#advance"));
  });

  test("a prop typed in part is replaced whole", () => {
    const source = inLayout("stream.thread #re|place=run");
    const items = completeAt(source, undefined, "#");
    expect(items[0]?.label).toBe("replace");
    expect(accept(source, items[0]!).text).toBe(inLayout("stream.thread #replace=run"));
  });

  test.each(["component thread", "layout chat"])("the six props are offered on a stream in a `%s`", (owner) => {
    expect(labels(`${owner} {\n  stream.thread #|\n}\n`, "#").slice(0, 6)).toEqual(NAMES);
  });

  test.each([
    ["a template in a stream", inOwner("stream", "template #kind=dialogue #|")],
    ["an element in a stream's template", inOwner("stream", "template.bubble { content #kind=dialogue #| { text } }")],
    ["a cast", inLayout("cast.actors #|")],
    ["a template in a cast", inOwner("cast", "template.actor #| { portrait { image } }")],
    ["a textstream", inLayout("textstream #|")],
    ["a plain element", inLayout("strip #|")],
    ["an element classed stream", inLayout("strip.stream #|")],
  ])("none of the five stream-only props is offered on %s", (_, source) => {
    const items = completeAt(source, undefined, "#");
    const clear = items.find((item) => item.label === "clear");
    expect((clear?.documentation as { value: string }).value).toContain("this element's content lasts");
    expect(items.map((item) => item.label).filter((label) => STREAM_ONLY.includes(String(label)))).toEqual([]);
  });

  test.each([
    ["#advance=|", ["click", "auto"]],
    ["#advance=au|", ["auto"]],
    ['#advance="|', ["click", "auto"]],
    ["#pause=1s #advance=| { template #kind=dialogue { text } }", ["click", "auto"]],
    ["#replace=|", ["run"]],
    ["#stack=|", ["top", "bottom"]],
    ["#stack = b|", ["bottom"]],
    ["#pause=|", []],
    ["#carry=|", []],
    ["#clear=|", []],
  ])("after `%s` the values offered are %j", (written, values) => {
    for (const head of ["stream", "stream.thread"]) {
      expect(labels(inLayout(`${head} ${written}`))).toEqual(values);
    }
  });

  test("accepting a value replaces the one written", () => {
    const source = inLayout("stream.thread #stack=t|op { template #kind=dialogue { text } }");
    const [item] = completeAt(source, undefined);
    expect(accept(source, item!).text).toBe(source.replace("t|op", "top"));
  });

  test.each(["cast #advance=|", "strip #stack=|", "textstream #replace=|", 'stream #tooltip="#advance=|'])(
    "no value is offered in `%s`",
    (head) => {
      const found = labels(inLayout(head));
      expect(found.filter((label) => ["click", "auto", "run", "top", "bottom"].includes(label))).toEqual([]);
    },
  );

  test.each(Object.entries(WRITTEN))("hovering over `%s` on a stream describes it", async (name, written) => {
    for (const head of ["stream", "stream.thread"]) {
      const source = inLayout(`${head} ${written} { template #kind=dialogue { text } }`);
      expect(await hoverAt(source, name)).toEqual({ value: PROPS[name as keyof typeof PROPS], marked: written });
    }
  });

  test.each([
    ["#advance=click", "click", "Each line waits for a click. The built-in value."],
    [
      "#advance=auto",
      "auto",
      "Each line follows the one before it, and the stream waits for a click at the last line before the story leaves it and at any line that ends with `>`.",
    ],
    [
      "#replace=run",
      "run",
      "Each new run replaces the entries of the runs before it: the leaving entries play their `@hide` while the carried ones move to their new place and the next line's entry arrives. With `#swap=wait`, the new page comes once the old entries are gone.",
    ],
    ["#stack=top", "top", "Lines fill the stream from its top. The built-in value."],
    [
      '#stack="bottom"',
      "bottom",
      "Each line arrives at the bottom of the stream and the entries before it move up.",
    ],
  ])("hovering over the value of `%s` describes the value", async (written, value, description) => {
    const source = inLayout(`stream.thread ${written} { template #kind=dialogue { text } }`);
    expect(await hoverAt(source, value)).toEqual({ value: description, marked: value });
  });

  test.each([
    ["#pause=0.6s", "0.6s", "pause"],
    ["#carry=1", "=1", "carry"],
    ["#advance=fast", "fast", "advance"],
  ] as const)("hovering over the value of `%s` describes the prop", async (written, needle, name) => {
    const source = inLayout(`stream.thread ${written} { template #kind=dialogue { text } }`);
    expect(await hoverAt(source, needle)).toEqual({ value: PROPS[name], marked: written });
  });

  test("a live value written over several lines leaves the prop's hover", async () => {
    const source = `store speed = "1s"\n\n${inLayout("stream.thread #pause={\n      speed\n    } { template #kind=dialogue { text } }")}`;
    expect((await hoverAt(source, "pause="))?.value).toBe(PROPS.pause);
    expect((await hoverAt(source, "speed\n"))?.value ?? "").not.toBe(PROPS.pause);
  });

  test("a live value keeps its own hover", async () => {
    const source = `store speed = "1s"\n\n${inLayout("stream.thread #pause={speed} { template #kind=dialogue { text } }")}`;
    expect((await hoverAt(source, "speed}"))?.value ?? "").not.toBe(PROPS.pause);
    expect((await hoverAt(source, "pause="))?.value).toBe(PROPS.pause);
  });

  test("hovering over `#clear` gives the stream's sentence on a stream and the element's elsewhere", async () => {
    expect(await hoverAt(inLayout("stream.thread #clear { template #kind=dialogue { text } }"), "clear")).toEqual({
      value: PROPS.clear,
      marked: "#clear",
    });
    expect((await hoverAt("component thread {\n  stream #clear { template #kind=dialogue { text } }\n}\n", "clear"))?.value).toBe(
      PROPS.clear,
    );
    expect((await hoverAt(inLayout("portrait #clear { image }"), "clear"))?.value).toContain(
      "this element's content lasts as long as the line that put it there",
    );
  });

  test.each(Object.entries(WRITTEN))("hovering over `%s` off a stream says where it applies", async (name, written) => {
    for (const source of [
      inLayout(`strip ${written} { text }`),
      inLayout(`cast ${written} { template.actor { image } }`),
      inLayout(`textstream ${written}`),
      inOwner("stream", `template #kind=dialogue ${written} { text }`),
    ]) {
      expect(await hoverAt(source, `${name}=`)).toEqual({
        value: messageText(propOutsideStream(name).message),
        marked: written,
      });
    }
  });

  test("the hover on `stream` names the props", async () => {
    const hover = await hoverAt(inLayout("stream { template #kind=dialogue { text } }"), "stream");
    for (const name of NAMES) {
      expect(hover?.value).toContain(`\`#${name}\``);
    }
  });

  test("the hover on `@carried` names `#carry`", async () => {
    expect(await hoverAt("override style.chat {\n  (>> bubble) {\n    (@carried) { opacity = 0.6 }\n  }\n}\n", "@carried")).toEqual({
      value:
        "`@carried` is true on a stream entry that was kept through a replace or `[[clear NAME]]`, by the stream's `#carry`. It is no longer `@latest` once a newer entry arrives.",
      marked: "@carried",
    });
  });
});
