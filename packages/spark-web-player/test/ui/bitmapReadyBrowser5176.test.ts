// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { VM_IN_PAGE } from "./harness/vmInPage";

const WIDTH = 2400;
const HEIGHT = 1350;

function bitmap(red: number): Buffer {
  const rows = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
  let noise = 1;
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      noise = (Math.imul(noise, 1103515245) + 12345) & 0x7fffffff;
      const at = y * (WIDTH * 3 + 1) + 1 + x * 3;
      rows[at] = red;
      rows[at + 1] = (noise >> 8) & 31;
      rows[at + 2] = (noise >> 16) & 31;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([size, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const BEFORE = "Hello there.";

const SOURCE = (origin: string, line: string) => `override config.ui {
  layouts_initial = { }
}

define image.dawn {
  src = "${origin}/dawn.png"
}

define image.dusk {
  src = "${origin}/dusk.png"
}

replace layout stage {
  backdrop {
    image
  }
}

replace layout main {
  content.said #kind=dialogue #clear { text }
  content.told #kind=action #clear { text }
}

scene start
  [[show backdrop dawn]]
  SAM: ${BEFORE}
  ${line}
end
`;

interface TraceEvent {
  name: string;
  ph: string;
  ts: number;
  args?: { imageType?: string };
}

let outDir: string;
let browser: Browser;
let server: Server;
let origin: string;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "bitmap-ready-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/lineStartPicturesPage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  writeFileSync(join(outDir, "page.html"), `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`);
  const files: Record<string, [string, Buffer]> = {
    "/page.html": ["text/html", readFileSync(join(outDir, "page.html"))],
    "/page.js": ["text/javascript", readFileSync(join(outDir, "page.js"))],
    "/dawn.png": ["image/png", bitmap(200)],
    "/dusk.png": ["image/png", bitmap(40)],
  };
  server = createServer((request, response) => {
    const file = files[request.url ?? ""];
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": file[0], "cache-control": "max-age=3600" }).end(file[1]);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  server?.close();
  rmSync(outDir, { recursive: true, force: true });
}, 60_000);

async function decodesAround(line: string): Promise<{ before: number[]; after: number[]; told: string }> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error(error.message));
    await page.goto(`${origin}/page.html`);
    await page.waitForFunction(() => "lineStartProbe" in window);
    await browser.startTracing(page, { categories: ["blink.user_timing", "disabled-by-default-devtools.timeline"] });
    await page.evaluate(async ([source, css]) => (window as any).lineStartProbe.boot(source, css), [SOURCE(origin, line), css] as const);
    const samples = (await page.evaluate(async (before) => (window as any).lineStartProbe.advance(before, 900), BEFORE)) as { background: string }[];
    const trace = JSON.parse((await browser.stopTracing()).toString()) as { traceEvents: TraceEvent[] };
    expect(samples.at(-1)!.background).toBe("dusk");
    const fired = trace.traceEvents.filter(({ name }) => name.startsWith("batch fired")).sort((a, b) => a.ts - b.ts).at(-1)!.ts;
    const decodes = trace.traceEvents.filter(({ name, ph, args }) => name === "Decode Image" && ph === "X" && args?.imageType === "png");
    const at = decodes.map(({ ts }) => Math.round((ts - fired) / 1000)).sort((a, b) => a - b);
    return { before: at.filter((ms) => ms < 0), after: at.filter((ms) => ms >= 0), told: `decodes at ${at.join(", ")} ms from the beat` };
  } finally {
    await context.close();
  }
}

describe("in Chromium, a large bitmap a line brings in (I-5176)", () => {
  test.each([
    ["at its start", "[[show backdrop dusk]] The sky darkens."],
    ["after its first words", "The sky darkens. [[show backdrop dusk]] It is late."],
  ])("is decoded before the beat fires, and not again in it, %s", async (_, line) => {
    const { before, after, told } = await decodesAround(line);
    expect(after, told).toEqual([]);
    expect(before.length, told).toBeGreaterThan(0);
  }, 120_000);
});
