// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";

const LINES = [
  "Somewhere with a better view of the river, if the gate is still open.",
  "Is it far from here? I only ask because the rain is about to start.",
  "Not if you keep up with me and leave the umbrella where it is.",
  "Then lead on, and tell me about the gate while we walk.",
];

const STORY = `replace layout exchange {
  stream.lines #advance=auto {
    template.line #kind=dialogue #variant=left {
      rule
      text
    }
    template.line #kind=dialogue #variant=right {
      rule
      text
    }
  }
}

override style.exchange {
  (@initial) { opacity = 0.5 }
  (>> rule) { height = "2px", visibility = "visible" }
  (>> line) {
    (@initial) { opacity = 0.25 }
    (@before) {
      content = "-"
      visibility = "visible"
    }
  }
}

scene start
  [[open exchange]]
  IRIS [left]: ${LINES[0]}
  TOBY [right]: ${LINES[1]}
  IRIS [left]: ${LINES[2]}
  TOBY [right]: ${LINES[3]} >
end
`;

interface Look {
  letters: number;
  exchange: string;
  line: string;
  shown: string[];
}

let outDir: string;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "presence-restyle-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/heldRoomPage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  writeFileSync(
    join(outDir, "page.html"),
    `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`,
  );
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  page = await context.newPage();
  await page.goto(pathToFileURL(join(outDir, "page.html")).href);
  await page.waitForFunction(() => "heldRoomProbe" in window);
  const css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  await page.evaluate(
    async ({ source, css }) => {
      const probe = (window as any).heldRoomProbe;
      await probe.start(source, css, "position: relative; width: 640px; height: 480px;");
      await probe.finish();
    },
    { source: STORY, css },
  );
}, 180_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
});

const mark = (name: string, value: string | null): Promise<Look> =>
  page.evaluate(
    ({ name, value }) => {
      const exchange = document.querySelector<HTMLElement>("#game-ui .exchange")!;
      if (value === null) {
        exchange.removeAttribute(name);
      } else {
        exchange.setAttribute(name, value);
      }
      const line = exchange.querySelector<HTMLElement>(".line")!;
      const look = (el: Element, pseudo?: string) => getComputedStyle(el, pseudo).visibility;
      return {
        letters: exchange.querySelectorAll(".textletter").length,
        exchange: getComputedStyle(exchange).opacity,
        line: getComputedStyle(line).opacity,
        shown: [
          look(exchange),
          look(line),
          look(line, "::before"),
          look(line.querySelector(".rule")!),
          look(line.querySelector(".textletter")!),
        ],
      };
    },
    { name, value },
  );

const restyled = async (act: () => Promise<unknown>): Promise<number> => {
  const cdp = await page.context().newCDPSession(page);
  const counts: number[] = [];
  cdp.on("Tracing.dataCollected", ({ value }) => {
    for (const event of value as unknown as { name: string; args: { elementCount?: number } }[]) {
      if (event.name === "UpdateLayoutTree") {
        counts.push(event.args.elementCount ?? 0);
      }
    }
  });
  await cdp.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: { includedCategories: ["devtools.timeline"], excludedCategories: ["*"] },
  });
  await act();
  const complete = new Promise((done) => cdp.once("Tracing.tracingComplete", done));
  await cdp.send("Tracing.end");
  await complete;
  await cdp.detach();
  expect(counts.length).toBeGreaterThan(0);
  return counts.reduce((sum, count) => sum + count, 0);
};

describe("in Chromium, changing the presence mark of a layout that holds a run's text (#5109)", () => {
  test("restyles the elements its styles name and none of the letters", async () => {
    const { letters } = await mark("data-presence", "initial");
    expect(letters).toBe(LINES.join("").length);
    expect(await restyled(() => mark("data-presence", "show"))).toBeLessThan(letters / 4);
    expect(await restyled(() => mark("data-presence", null))).toBeLessThan(letters / 4);
  });

  test("applies an `@initial` style to the marked element and to the parts inside it", async () => {
    expect(await mark("data-presence", "initial")).toMatchObject({ exchange: "0.5", line: "0.25" });
    expect(await mark("data-presence", null)).toMatchObject({ exchange: "1", line: "1" });
  });

  test.each([
    ["data-presence", "waiting"],
    ["data-held-room", ""],
    ["data-swap-state", "gone"],
  ])("%s=%s hides every part inside, those a style marks visible included, and its end shows them", async (name, value) => {
    expect((await mark(name, value)).shown).toEqual(["hidden", "hidden", "hidden", "hidden", "hidden"]);
    expect((await mark(name, null)).shown).toEqual(["visible", "visible", "visible", "visible", "visible"]);
  });
});
