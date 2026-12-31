import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, expect } from "vitest";
import { VM_IN_PAGE } from "./vmInPage";
import type { Fault, Shown, Told } from "./wordsWaitPage";

export const BEFORE = "Hello there.";

export const LONG = "The harbour is empty now and the boats have all gone out with the tide.";

export const SHORT = "Look at that.";

export interface Look {
  typewriter?: string;
  box?: string;
  portrait?: string;
  extra?: string;
  line?: string;
  layouts?: string;
}

export const LAYOUTS = `layout page {
  margin { slot { main } }
}

replace layout stage {
}
replace layout main {
  portrait #clear { image }
  box {
    speakername #clear { text }
    content.said #kind=dialogue #clear { text }
  }
}
`;

export const PORTRAIT = (fade: string) => `(>> portrait) {
    position = "absolute"
    top = "10%"
    width = "120px"
    height = "160px"
    opacity = 1
    transition = "opacity ${fade} linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }`;

export const SOURCE = ({ typewriter = "", box = 'transition = "layout 0.3s linear"', portrait = "0.6s", extra = "", line = `MIA: [[mia]] ${LONG}`, layouts = LAYOUTS }: Look) => `override config.ui {
  layouts_initial = { }
}

define character.sam {
  name = "SAM"
}

define character.mia {
  name = "MIA"
}

define image.sam {
  src = "https://example.com/sam.png"
}

define image.mia {
  src = "https://example.com/mia.png"
}

${typewriter ? `override typewriter.dialogue {\n  ${typewriter}\n}\n` : ""}
${layouts}

define style.page {
  (>> margin) {
    position = "static"
  }
}

override style.main {
  (>> speakername) {
    position = "static"
    height = "20px"
  }
  (>> said) {
    position = "static"
    font_size = "16px"
  }
  ${PORTRAIT(portrait)}
}

define style.box {
  display = "block"
  position = "static"
  width = "300px"
  padding = "10px"
  background = "rgb(0, 0, 90)"
  ${box}
}

${extra}

scene start
  SAM: [[sam]] ${BEFORE}
  ${line}
  SAM: The last line.
end
`;

let outDir: string;
let browser: Browser;
let page: Page;
export let css: string;

export function openWordsPage(): void {
  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), "words-wait-"));
    await build({
      entryPoints: [resolve(__dirname, "wordsWaitPage.ts")],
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
    css = readFileSync(resolve(__dirname, "../../../src/spark-web-player.css"), "utf8");
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "wordsProbe" in window);
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    rmSync(outDir, { recursive: true, force: true });
  }, 60_000);
}

export interface Played {
  seen: Shown[];
  told: Told[];
  start: number;
}

export const onPage = <T>(work: (page: Page) => Promise<T>): Promise<T> => work(page);

export const boot = async (page: Page, source: string, latency = 0, fault: Fault = {}, drawings: Record<string, string> = {}) => {
  await page.evaluate(([source, css, latency, drawings]) => (window as any).wordsProbe.boot(source, css, latency, drawings), [source, css, latency, drawings] as const);
  if (Object.keys(fault).length > 0) {
    await page.evaluate((fault) => (window as any).wordsProbe.breakWith(fault), fault);
  }
};

export const advance = (page: Page, ms: number, clicks: number[] = [], before = BEFORE, whole?: number) =>
  page.evaluate(([before, ms, clicks, whole]) => (window as any).wordsProbe.advance(before, ms, clicks, whole), [before, ms, clicks, whole] as const) as Promise<Played>;

export const play = (look: Look, { ms = 1100, latency = 0, fault, clicks = [], whole }: { ms?: number; latency?: number; fault?: Fault; clicks?: number[]; whole?: number } = {}) =>
  onPage(async (page) => {
    await boot(page, SOURCE(look), latency, fault);
    return advance(page, ms, clicks, BEFORE, whole);
  });

export const tell = ({ seen }: Pick<Played, "seen">) =>
  seen
    .map(
      (s, i) =>
        `${i}: ${Math.round(s.at)} words=${s.words}${s.old ? " old" : ""} name=${s.name}@${s.nameOpacity.toFixed(2)} box=${s.width.toFixed(1)}x${s.height.toFixed(1)}@${s.boxOpacity.toFixed(2)} ${s.portraits.map(({ picture, shown }) => `${picture}@${shown.toFixed(2)}`).join(" ")}`,
    )
    .join("\n");

export const FADES = `MIA: [[show portrait mia over 0.6s]] `;

export const changed = ({ seen }: Played) => seen.findIndex((s) => !s.old);

export const typedAt = ({ seen }: Played) => seen.findIndex((s) => s.words > 0);

export const clickedAt = ({ seen }: Pick<Played, "seen">) => seen.findIndex(({ clicks }) => clicks > 1);

export const expectShownByClick = (played: Played) => {
  const told = tell(played);
  const clicked = clickedAt(played);
  expect(clicked, told).toBeGreaterThan(0);
  expect(typedAt(played), told).toBeGreaterThanOrEqual(clicked);
  expect(typedAt(played) - clicked, told).toBeLessThanOrEqual(4);
};

export const resizedAt = ({ seen }: Played) => seen.findLastIndex((s, i) => i > 0 && Math.abs(s.height - seen[i - 1]!.height) > 0.05);

export const fadedAt = ({ seen }: Played) => {
  const last = seen.findLastIndex(({ portraits }) => portraits.some(({ picture, shown }) => picture === "sam" && shown > 0.001) || portraits.some(({ picture, shown }) => picture === "mia" && shown < 0.999));
  return last + 1;
};

export const beeps = ({ told }: Played) => told.filter(({ method, params }) => method === "audio/batch" && params.updates.some((update: any) => update.control === "start"));

export const heardAt = (played: Played, latency: number) => beeps(played)[0]!.params.time + latency - played.start;

export const lineAt = ({ told, start }: Pick<Played, "told" | "start">, latency: number) =>
  told.find(({ method, params }) => method === "ui/write-text" && params.time != null)!.params.time + latency - start;

export const wholeOf = (text: string) => text.replace(/ /g, "").length;
