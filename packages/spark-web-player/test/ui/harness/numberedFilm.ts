import type { Page } from "playwright";

export interface NumberedSample {
  opacity: number;
  wide: number;
  line?: { name: string; colour: string; height: number };
}

export interface FilmedFrame {
  number: number;
  shown: NumberedSample;
  page: NumberedSample;
}

export const NUMBER_BITS = 10;

export const NUMBER_CELL = 8;

export const NUMBER_TOP = 200;

const PICTURE_SHADE = 32 / 255;

interface Area {
  left: number;
  top: number;
  width: number;
  height: number;
}

export async function filmNumbered(page: Page, area: Area, work: () => Promise<unknown>, samples: () => Promise<NumberedSample[]>): Promise<FilmedFrame[]> {
  const cdp = await page.context().newCDPSession(page);
  const arrived: { at: number; data: string }[] = [];
  let last = 0;
  let captured = () => {};
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const at = metadata.timestamp ?? last;
    arrived.push({ at, data });
    last = Math.max(last, at);
    captured();
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
  });
  await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  await work();
  const drawn = (await samples()).length - 1;
  const until = await page.evaluate(() => new Promise<number>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(Date.now() / 1000)))));
  await new Promise<void>((resolve) => {
    captured = () => last >= until && resolve();
    captured();
  });
  await cdp.send("Page.stopScreencast");
  await cdp.detach();
  const pictures = arrived.sort((a, b) => a.at - b.at).map(({ data }) => data);
  const own = await samples();
  const reader = await page.context().newPage();
  try {
    const shown = await reader.evaluate(
      async ({ pictures, area, bits, cell, top, shade }) => {
        const read: { number: number; opacity: number; wide: number }[] = [];
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true })!;
        for (const picture of pictures) {
          const bytes = Uint8Array.from(atob(picture), (char) => char.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
          canvas.width = image.width;
          canvas.height = image.height;
          context.drawImage(image, 0, 0);
          const red = (x: number, y: number) => context.getImageData(Math.round(x), Math.round(y), 1, 1).data[0]!;
          let number = 0;
          for (let bit = 0; bit < bits; bit += 1) {
            number += red((bit + 0.5) * cell, top + cell / 2) > 127 ? 2 ** bit : 0;
          }
          const middle = Math.round(area.top + area.height / 2);
          const row = context.getImageData(Math.round(area.left), middle, Math.round(area.width), 1).data;
          const white = row[4 * 3]!;
          let covered = 0;
          for (let x = 0; x < row.length && white > 0; x += 4) {
            covered += Math.max(0, Math.min(1, (1 - row[x]! / white) / (1 - shade)));
          }
          read.push({ number, opacity: white / 255, wide: (covered * 100) / (row.length / 4) });
        }
        return read;
      },
      { pictures, area, bits: NUMBER_BITS, cell: NUMBER_CELL, top: NUMBER_TOP, shade: PICTURE_SHADE },
    );
    const back = shown.findIndex(({ number }, i) => i > 0 && number < shown[i - 1]!.number);
    if (back > 0) {
      throw new Error(`the screen went back from frame ${shown[back - 1]!.number} to frame ${shown[back]!.number}`);
    }
    if (!shown.some(({ number }) => number >= drawn)) {
      throw new Error(`the film ends before frame ${drawn}, the last one the page drew`);
    }
    return shown.flatMap(({ number, ...seen }) => (own[number] ? [{ number, shown: seen, page: own[number]! }] : []));
  } finally {
    await reader.close();
  }
}
