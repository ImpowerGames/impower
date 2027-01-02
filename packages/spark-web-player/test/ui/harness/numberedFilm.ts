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

const readPictures = (reader: Page, area: Area, pictures: string[]): Promise<(NumberedSample & { number: number | undefined })[]> =>
  reader.evaluate(
    async ({ pictures, area, bits, cell, top, shade }) => {
      const read: { number: number | undefined; opacity: number; wide: number }[] = [];
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      for (const picture of pictures) {
        const bytes = Uint8Array.from(atob(picture), (char) => char.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        canvas.width = image.width;
        canvas.height = image.height;
        context.drawImage(image, 0, 0);
        const red = (x: number, y: number) => context.getImageData(Math.round(x), Math.round(y), 1, 1).data[0]!;
        const lit = (index: number) => red((index + 0.5) * cell, top + cell / 2) > 127;
        let number: number | undefined;
        if (lit(bits) !== lit(0)) {
          number = 0;
          for (let bit = 0; bit < bits; bit += 1) {
            number += lit(bit) ? 2 ** bit : 0;
          }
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

export async function filmNumbered(page: Page, area: Area, work: () => Promise<unknown>, samples: () => Promise<NumberedSample[]>): Promise<FilmedFrame[]> {
  const cdp = await page.context().newCDPSession(page);
  const arrived: { at: number; data: string }[] = [];
  let captured = () => {};
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    arrived.push({ at: metadata.timestamp ?? arrived.at(-1)?.at ?? 0, data });
    captured();
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
  });
  await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  await work();
  const drawn = (await samples()).length - 1;
  const reader = await page.context().newPage();
  try {
    const read: (NumberedSample & { at: number; number: number | undefined })[] = [];
    while (!read.some(({ number }) => number !== undefined && number >= drawn)) {
      if (arrived.length === read.length) {
        await new Promise<void>((resolve) => {
          captured = resolve;
        });
      }
      const next = arrived.slice(read.length);
      const seen = await readPictures(reader, area, next.map(({ data }) => data));
      read.push(...seen.map((each, i) => ({ ...each, at: next[i]!.at })));
    }
    await cdp.send("Page.stopScreencast");
    await cdp.detach();
    const own = await samples();
    const pictures = read.sort((a, b) => a.at - b.at);
    const shown = pictures.slice(pictures.findIndex(({ number }) => number !== undefined)).map(({ at: _, number, ...each }, i, numbered) => {
      if (number === undefined) {
        throw new Error(`the screen showed no number after frame ${numbered[i - 1]!.number}`);
      }
      return { ...each, number };
    });
    const back = shown.findIndex(({ number }, i) => i > 0 && number < shown[i - 1]!.number);
    if (back > 0) {
      throw new Error(`the screen went back from frame ${shown[back - 1]!.number} to frame ${shown[back]!.number}`);
    }
    return shown.flatMap(({ number, ...seen }) => (own[number] ? [{ number, shown: seen, page: own[number]! }] : []));
  } finally {
    await reader.close();
  }
}
