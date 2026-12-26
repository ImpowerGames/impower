// @vitest-environment node
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ORDER_CASES, type EditsArrive, type OrderCase } from "../../../packages/sparkdown/test/typecheck/workerOrder";
import { bundlePage } from "../components/pageBundle";

const LIMIT = 120_000;

let browser: Browser;
let page: Page;
let worker: string;

beforeAll(async () => {
  const [script, bundledWorker] = await Promise.all([
    bundlePage("test/build/typeCheckOrderPage.ts"),
    bundlePage("test/build/typeCheckOrderWorker.ts"),
  ]);
  worker = bundledWorker;
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.addScriptTag({ content: script });
}, LIMIT);

afterAll(async () => {
  await browser?.close();
});

type OrderInWorker = (asked: OrderCase, arrive: EditsArrive, worker: string) => Promise<string[]>;

const orderInWorker = (asked: OrderCase, arrive: EditsArrive) =>
  page.evaluate(
    ([asked, arrive, worker]) => (window as unknown as { orderInWorker: OrderInWorker }).orderInWorker(asked, arrive, worker),
    [asked, arrive, worker] as const,
  );

describe("a type check and the messages around it, in a browser's worker (I-4240)", () => {
  it.each(ORDER_CASES)("$name", async ({ order, ...asked }) => {
    expect(await orderInWorker(asked, "while the compile runs")).toEqual(order);
  }, LIMIT);

  it.each(ORDER_CASES.filter(({ then }) => then !== "nothing"))("$name, posted before the compile begins", async ({ order, ...asked }) => {
    expect(await orderInWorker(asked, "before the compile begins")).toEqual(order);
  }, LIMIT);
});
