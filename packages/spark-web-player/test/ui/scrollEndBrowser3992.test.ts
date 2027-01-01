// @vitest-environment node
import { build } from "esbuild";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const ROW = `<div style="height:60px;flex:none"></div>`;

const ROWS = ROW.repeat(4);

const RISE = "translate:0 40px;";

const scroller = (content: string, style = "position:relative;") =>
  `<div id="el" style="${style}height:160px;width:200px;overflow-y:auto;display:flex;flex-direction:column;font:16px/20px sans-serif">${content}</div>`;

const SETTLED_ROWS = 4 * 60 - 160;

let browser: Browser;
let page: Page;

beforeAll(async () => {
  const built = await build({
    stdin: {
      contents: `import { scrollEnd } from "./scrollEnd"; window.scrollEnd = scrollEnd;`,
      resolveDir: resolve(__dirname, "../../src/app/utils"),
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    write: false,
  });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.setContent("<!doctype html><body style='margin:0'><main></main></body>");
  await page.addScriptTag({ content: built.outputFiles[0]!.text });
}, 180_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

const endOf = (html: string) =>
  page.evaluate((html) => {
    document.querySelector("main")!.innerHTML = html;
    const el = document.getElementById("el")!;
    const found = (window as any).scrollEnd(el, [], () => false) as number;
    return { found, stretched: el.scrollHeight - el.clientHeight };
  }, html);

describe("in Chromium, the end of a scroller whose last entry sits 40px below its place (I-3992)", () => {
  test.each<[string, string, number]>([
    ["with nothing else in it", scroller(`${ROWS.slice(ROW.length)}<div style="height:60px;flex:none;${RISE}"></div>`), SETTLED_ROWS],
    ["with a fixed element as its last child", scroller(`${ROWS.slice(ROW.length)}<div style="height:60px;flex:none;${RISE}"></div><div style="position:fixed;top:400px;height:40px">x</div>`), SETTLED_ROWS],
    [
      "with an absolute element as its last child that is placed by an element around the scroller",
      scroller(`${ROWS.slice(ROW.length)}<div style="height:60px;flex:none;${RISE}"></div><div style="position:absolute;top:400px;height:40px">x</div>`, ""),
      SETTLED_ROWS,
    ],
    [
      "with an element as its last child that is not displayed and has a tall margin",
      scroller(`${ROWS.slice(ROW.length)}<div style="height:60px;flex:none;${RISE}"></div><div style="display:none;margin-bottom:400px"></div>`),
      SETTLED_ROWS,
    ],
    [
      "with its entries inside an element that has no box",
      scroller(`<div style="display:contents">${ROWS.slice(ROW.length)}<div style="height:60px;flex:none;${RISE}"></div></div>`),
      SETTLED_ROWS,
    ],
    [
      "whose rising part is inside an element with no height",
      scroller(`${ROWS}<div style="height:0;flex:none"><div style="height:50px;${RISE}"></div></div>`),
      SETTLED_ROWS + 50,
    ],
    [
      "whose words reach below their box beside an element inside it",
      scroller(`${ROWS}<div style="height:20px;flex:none;${RISE}"><b>1</b> one<br>two<br>three</div>`),
      SETTLED_ROWS + 60,
    ],
    [
      "whose words reach below their box",
      scroller(`${ROWS}<div style="height:20px;flex:none;${RISE}">one<br>two<br>three</div>`),
      SETTLED_ROWS + 60,
    ],
    [
      "whose rising part is inside words that run in a line",
      scroller(`${ROWS.slice(ROW.length)}<div style="height:60px;flex:none"><span><span style="display:inline-block;vertical-align:top;height:60px;${RISE}">one</span></span></div>`),
      SETTLED_ROWS,
    ],
    [
      "whose last word rises inside words that reach below their box",
      scroller(`${ROWS}<div style="height:20px;flex:none"><span>one<br>two<br><span style="display:inline-block;${RISE}">three</span></span></div>`),
      SETTLED_ROWS + 60,
    ],
    [
      "whose widely spaced words reach below their box inside an element that runs in a line",
      scroller(`${ROWS}<div style="height:20px;flex:none;line-height:40px;${RISE}"><span>one<br>two</span></div>`),
      SETTLED_ROWS + 80,
    ],
    [
      "whose first word rises beside words that reach below their box",
      scroller(`${ROWS}<div style="height:20px;flex:none"><span style="display:inline-block;translate:0 60px">one</span><br>two<br>three</div>`),
      SETTLED_ROWS + 60,
    ],
    [
      "whose first word rises inside widely spaced words that reach below their box",
      scroller(`${ROWS}<div style="height:20px;flex:none;line-height:40px"><span><span style="display:inline-block;translate:0 80px">one</span><br>two</span></div>`),
      SETTLED_ROWS + 80,
    ],
    [
      "whose words reach below their box inside an element that has no box",
      scroller(`${ROWS}<div style="height:20px;flex:none;${RISE}"><span style="display:contents">one<br>two<br>three</span></div>`),
      SETTLED_ROWS + 60,
    ],
    [
      "whose small words reach below their box",
      scroller(`${ROWS}<div style="height:20px;flex:none;line-height:1.5;${RISE}"><span style="font-size:8px">one<br>two<br>three</span></div>`),
      SETTLED_ROWS + 72,
    ],
    [
      "whose lowest line holds only small pieces in a taller line",
      scroller(`${ROWS}<div style="height:20px;flex:none;line-height:60px;${RISE}"><span style="font-size:8px;line-height:20px"><span style="display:inline-block">one</span></span></div>`),
      SETTLED_ROWS + 60,
    ],
    [
      "that is words of its own after a part that rises",
      scroller(`${ROWS}<div style="display:contents"><span style="flex:none;height:20px;translate:0 60px">one</span>two</div>`),
      SETTLED_ROWS + 40,
    ],
    [
      "with an empty element below what rises",
      scroller(`${ROWS}<div style="height:0;flex:none"><div style="height:50px;margin-bottom:10px;${RISE}"></div><div></div></div>`),
      SETTLED_ROWS + 50,
    ],
    [
      "with room below its content",
      scroller(`${ROWS.slice(ROW.length)}<div style="height:60px;flex:none;margin-bottom:10px;${RISE}"></div>`, "position:relative;padding-bottom:10px;"),
      SETTLED_ROWS + 10,
    ],
  ])("is where its content is laid out, %s", async (_, html, settled) => {
    const { found, stretched } = await endOf(html);
    expect(stretched).toBeGreaterThan(settled + 15);
    expect(found).toBe(settled);
  });

  test("counts an absolute element that the scroller places", async () => {
    const { found, stretched } = await endOf(
      scroller(`${ROWS.slice(ROW.length)}<div style="height:60px;flex:none;${RISE}"></div><div style="position:absolute;top:220px;height:40px;width:10px"></div>`),
    );
    expect(stretched).toBe(SETTLED_ROWS + 40);
    expect(found).toBe(SETTLED_ROWS + 20);
  });
});
