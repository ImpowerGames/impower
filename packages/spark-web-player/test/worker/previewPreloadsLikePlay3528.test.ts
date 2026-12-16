import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { PreviewCompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/PreviewCompileProgramMessage";
import { UpdateCompilerDocumentMessage } from "@impower/sparkdown/src/compiler/classes/messages/UpdateCompilerDocumentMessage";
import { UpdateCompilerFileMessage } from "@impower/sparkdown/src/compiler/classes/messages/UpdateCompilerFileMessage";
import { afterEach, describe, expect, it } from "vitest";
import { PreviewHintMessage } from "../../src/main/workers/messages/PreviewHintMessage";
import { createPlayerHarness, MAIN_URI, settle, writtenText } from "./playerHarness";

const PICTURES = ["hall", "nova", "rex", "mia", "attic", "cellar"];
const SOUNDS = ["chime", "theme", "storm"];

const SOURCE = `${PICTURES.map(
  (name) => `define ${name} as image with
  src = "https://example.com/${name}.png"
end
`,
).join("\n")}
${SOUNDS.map(
  (name) => `define ${name} as audio with
  src = "https://example.com/${name}.mp3"
end
`,
).join("\n")}
define assets as config with
  predict_distance = 3
end

scene start
  [[show backdrop hall]]
  ((play sound chime))
  Line one.
  [[show portrait nova]]
  Line two.
  ((play music theme))
  Line three.
  [[show portrait rex]]
  Line four.
  [[show portrait mia]]
  Line five.
  -> Next
end

scene Next
  [[show backdrop attic]]
  ((play music storm))
  Line six.
  [[show backdrop cellar]]
  Line seven.
  done
end
`;

const lineOf = (text: string) => SOURCE.split("\n").indexOf(`  ${text}`);

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

let h: Harness | undefined;

afterEach(() => {
  h?.dispose();
  h = undefined;
});

const open = async (line: number, manualClock = false) => {
  h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: SOURCE }],
    startFrom: { file: MAIN_URI, line },
    manualClock,
  });
  const win = h.overlay.ownerDocument.defaultView as any;
  win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
  await h.compile();
  await h.select(line);
  await settle(40);
  return h;
};

const ops = (sent: any[]): any[] =>
  sent.flatMap((m) =>
    m?.method === "ui/beat" || m?.method === "ui/batch" ? ops(m.params.messages) : [m],
  );

const nameOf = (item: any) =>
  (item.kind === "audio" ? item.params.src : item.src).split("/").at(-1).split(".")[0];

const names = (items: any[]): string[] => items.map(nameOf);

const byPriority = (sent: any[]) => {
  let last: Record<number, string[]> = { 1: [], 2: [], 3: [] };
  for (const m of ops(sent)) {
    if (m?.method === "assets/prefetch" && m.params.replace !== undefined) {
      if (m.params.replace) {
        last = { 1: [], 2: [], 3: [] };
      }
      last[m.params.priority]!.push(...names(m.params.items));
    }
  }
  return last;
};

const merged = (lanes: Record<number, string[]>) => ({
  2: [...lanes[1]!, ...lanes[2]!].sort(),
  3: [...lanes[3]!].sort(),
});

const inPage = (sent: any[]) => merged(byPriority(sent));

const hinted = (sent: any[]) => {
  const { cursor, predicted } = sent
    .filter((m) => PreviewHintMessage.type.isNotification(m))
    .at(-1)!.params as PreviewHintMessage.Notification["params"];
  const lanes = { 1: names(predicted!.next), 2: names(predicted!.scene), 3: names(predicted!.successors) };
  return {
    cursor: names(cursor),
    next: lanes[1],
    predicted: merged(lanes),
  };
};

const drawn = (sent: any[]) =>
  ops(sent)
    .filter((m) => m?.method === "assets/draw")
    .at(-1)
    ?.params.pictures.map(({ target, distance, content }: any) => [target, distance, content.imageNames]);

const setPlayAudio = async (harness: Harness, enabled: boolean) => {
  await harness.controller.handleSetPlayAudio({
    jsonrpc: "2.0",
    id: 1,
    method: "preview/setPlayAudio",
    params: { enabled },
  });
  await settle(40);
};

const playUntil = async (harness: Harness, shown: () => boolean) => {
  const deadline = Date.now() + 30_000;
  while (!shown() && Date.now() < deadline) {
    await harness.tick(1000 / 60, 10);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

const changeFile = (harness: Harness) =>
  harness.page.sendRequest(UpdateCompilerFileMessage.type, {
    file: { uri: "file:///local/note.txt", type: "text", name: "note", ext: "txt", text: "x" },
  } as any);

const TEXT_LINES = ["one", "two", "three", "four", "five", "six", "seven"].map((n) => `Line ${n}.`);

const AHEAD: Record<string, { images: [string[], string[]]; all: [string[], string[]] }> = {
  "Line one.": { images: [["nova", "rex"], []], all: [["nova", "rex", "theme"], []] },
  "Line two.": { images: [["rex", "mia"], []], all: [["rex", "mia", "theme"], []] },
  "Line three.": { images: [["rex", "mia"], ["attic"]], all: [["rex", "mia"], ["attic", "storm"]] },
  "Line four.": { images: [["mia"], ["attic", "cellar"]], all: [["mia"], ["attic", "cellar", "storm"]] },
  "Line five.": { images: [["attic"], ["cellar"]], all: [["attic", "storm"], ["cellar"]] },
  "Line six.": { images: [["cellar"], []], all: [["cellar"], []] },
  "Line seven.": { images: [[], []], all: [[], []] },
};

const keyed = ([scene, successors]: [string[], string[]]) => ({ 2: [...scene].sort(), 3: [...successors].sort() });

const NEXT: Record<string, string[]> = {
  "Line one.": ["nova"],
  "Line two.": ["rex"],
  "Line three.": ["rex"],
  "Line four.": ["mia"],
  "Line five.": ["attic"],
  "Line six.": ["cellar"],
  "Line seven.": [],
};

const pictures = (list: string[]) => list.filter((name) => PICTURES.includes(name));

describe("the stopped preview preloads what PLAY preloads at the same line (#3528)", () => {
  it.each(["Line two.", "Line four."])("PLAY predicts the beats after %s", async (text) => {
    const harness = await open(lineOf(text), true);
    const before = harness.toRouter.length;
    const previewDrawn = drawn(harness.toRouter);
    await harness.controller.startGameAndApp();
    await settle(40);
    const sent = () => harness.toRouter.slice(before);
    await playUntil(harness, () => writtenText(sent()).includes(text));
    expect(writtenText(sent())).toContain(text);
    expect(inPage(sent())).toEqual(keyed(AHEAD[text]!.all));
    expect(pictures(byPriority(sent())[1]!)).toEqual(NEXT[text]);
    await harness.tick(100, 60);
    expect(drawn(sent())).toEqual(previewDrawn);
    await harness.controller.destroyGameAndApp();
  }, 120_000);

  it("the preview and its hint predict the same beats at every line, forward and back, and ask for sounds only while beat audio is on", async () => {
    const harness = await open(lineOf(TEXT_LINES[0]!));
    for (const audio of [false, true, false]) {
      await setPlayAudio(harness, audio);
      for (const text of [...TEXT_LINES.slice(1), ...[...TEXT_LINES].reverse().slice(1)]) {
        const page = harness.toRouter.length;
        const worker = harness.toPage.length;
        await harness.select(lineOf(text));
        await settle(40);
        const expected = keyed(AHEAD[text]![audio ? "all" : "images"]);
        const hint = hinted(harness.toPage.slice(worker));
        expect({ text, audio, engine: inPage(harness.toRouter.slice(page)) }).toEqual({ text, audio, engine: expected });
        expect({ text, audio, hint: hint.predicted }).toEqual({ text, audio, hint: expected });
        const nearest = pictures(byPriority(harness.toRouter.slice(page))[1]!);
        expect({ text, audio, nearest }).toEqual({ text, audio, nearest: NEXT[text] });
        expect({ text, audio, hinted: pictures(hint.next) }).toEqual({ text, audio, hinted: NEXT[text] });
        if (text === "Line one.") {
          expect(hint.cursor).toEqual(audio ? ["hall", "chime"] : ["hall"]);
        }
      }
    }
  }, 240_000);

  it("starts the sounds' prediction when beat audio is switched on, and replaces it without them when switched off", async () => {
    const text = "Line three.";
    const harness = await open(lineOf(text));
    for (const audio of [true, false]) {
      const page = harness.toRouter.length;
      const worker = harness.toPage.length;
      await setPlayAudio(harness, audio);
      const expected = keyed(AHEAD[text]![audio ? "all" : "images"]);
      expect(inPage(harness.toRouter.slice(page))).toEqual(expected);
      expect(hinted(harness.toPage.slice(worker)).predicted).toEqual(expected);
      const replaced = ops(harness.toRouter.slice(page)).find((m) => m.method === "assets/prefetch");
      expect(replaced.params.replace).toBe(true);
    }
  }, 120_000);

  it("lets the prediction stand for a highlighted suggestion that leaves the lines ahead as they are", async () => {
    const text = "Line two.";
    const harness = await open(lineOf(text));
    const line = lineOf("[[show portrait nova]]");
    const start = SOURCE.split("\n")[line]!.indexOf("nova");
    const page = harness.toRouter.length;
    const worker = harness.toPage.length;
    const ownDrawn = drawn(harness.toRouter);
    await harness.suggest(
      [{ range: { start: { line, character: start }, end: { line, character: start + 4 } }, text: "mia" }],
      line,
    );
    const sent = harness.toRouter.slice(page);
    expect(ops(sent).filter((m) => m?.method === "assets/prefetch")).toEqual([]);
    expect(inPage(harness.toRouter)).toEqual(keyed(AHEAD[text]!.images));
    expect(drawn(sent)).toEqual(ownDrawn);
    const hints = harness.toPage.slice(worker).filter((m) => PreviewHintMessage.type.isNotification(m));
    expect(hints.map((m) => [names(m.params.cursor), m.params.predicted])).toEqual([[["mia"], null]]);
  }, 120_000);

  it("sends nothing again after an edit that leaves the files ahead the same, and the new list after one that changes it", async () => {
    const line = lineOf("Line two.");
    const harness = await open(line);
    const edit = async (at: number, from: string, text: string) => {
      const start = SOURCE.split("\n")[at]!.indexOf(from);
      const page = harness.toRouter.length;
      const worker = harness.toPage.length;
      await harness.edit([
        {
          range: { start: { line: at, character: start }, end: { line: at, character: start + from.length } },
          text,
        },
      ]);
      await harness.compile();
      await harness.select(line);
      await settle(40);
      return { page: harness.toRouter.slice(page), worker: harness.toPage.slice(worker) };
    };
    const worded = await edit(line, "two", "2");
    expect(writtenText(worded.page)).toContain("Line 2.");
    expect(ops(worded.page).filter((m) => m.method === "assets/prefetch")).toEqual([]);
    expect(worded.worker.filter((m) => PreviewHintMessage.type.isNotification(m))).toEqual([]);
    const swapped = await edit(lineOf("[[show portrait rex]]"), "rex", "attic");
    expect(inPage(swapped.page)).toEqual(keyed([["attic", "mia"], []]));
  }, 120_000);

  it("hints the lines ahead again when an edit that changed them is undone", async () => {
    const text = "Line two.";
    const harness = await open(lineOf(text));
    const line = lineOf("[[show portrait rex]]");
    const start = SOURCE.split("\n")[line]!.indexOf("rex");
    const replace = async (from: string, to: string) => {
      await harness.edit([
        { range: { start: { line, character: start }, end: { line, character: start + from.length } }, text: to },
      ]);
      await harness.compile();
      await settle(40);
    };
    const edited = harness.toRouter.length;
    await replace("rex", "attic");
    expect(inPage(harness.toRouter.slice(edited))).toEqual(keyed([["attic", "mia"], []]));
    const worker = harness.toPage.length;
    const { page } = harness;
    await page.sendRequest(UpdateCompilerDocumentMessage.type, {
      textDocument: { uri: MAIN_URI, version: harness.version() + 1 },
      contentChanges: [
        { range: { start: { line, character: start }, end: { line, character: start + 5 } }, text: "rex" },
      ],
    } as any);
    await page.sendRequest(CompileProgramMessage.type, { textDocument: { uri: MAIN_URI } } as any);
    await harness.select(lineOf(text));
    expect(hinted(harness.toPage.slice(worker)).predicted).toEqual(keyed(AHEAD[text]!.images));
  }, 120_000);

  it("sends the prediction again after a project file changed, since the page dropped what it held of it", async () => {
    const text = "Line two.";
    const harness = await open(lineOf(text));
    const expected = keyed(AHEAD[text]!.images);
    const worker = harness.toPage.length;
    await changeFile(harness);
    await harness.select(lineOf(text));
    expect(hinted(harness.toPage.slice(worker)).predicted).toEqual(expected);
    const page = harness.toRouter.length;
    await changeFile(harness);
    await harness.compile();
    await settle(40);
    expect(inPage(harness.toRouter.slice(page))).toEqual(expected);
  }, 120_000);

  it("drops the preview's prediction when PLAY starts with nothing ahead", async () => {
    const harness = await open(lineOf("Line seven."), true);
    const before = harness.toRouter.length;
    await harness.controller.startGameAndApp();
    await settle(40);
    const sent = () => harness.toRouter.slice(before);
    await playUntil(harness, () => writtenText(sent()).includes("Line seven."));
    const replaced = ops(sent()).filter((m) => m?.method === "assets/prefetch" && m.params.replace);
    expect(replaced.map((m) => m.params.items)).toEqual([[]]);
    await harness.controller.destroyGameAndApp();
  }, 120_000);

  it("asks for no prediction from the page while PLAY runs", async () => {
    const harness = await open(lineOf("Line one."), true);
    await harness.controller.startGameAndApp();
    await settle(40);
    const worker = harness.toPage.length;
    await harness.selectWithoutWaiting(lineOf("Line five."));
    const line = lineOf("[[show portrait nova]]");
    const start = SOURCE.split("\n")[line]!.indexOf("nova");
    await harness.page.sendRequest(PreviewCompileProgramMessage.type, {
      textDocument: { uri: MAIN_URI, version: harness.version() },
      contentChanges: [
        { range: { start: { line, character: start }, end: { line, character: start + 4 } }, text: "mia" },
      ],
    } as any).catch(() => {});
    await settle(40);
    expect(harness.toPage.slice(worker).filter((m) => PreviewHintMessage.type.isNotification(m))).toEqual([]);
    await harness.controller.destroyGameAndApp();
  }, 120_000);
});
