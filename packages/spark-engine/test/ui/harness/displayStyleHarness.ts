import type { Instructions } from "../../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks } from "./uiTestHarness";

const LAYOUT = `replace layout main {
  content #kind=action #clear {
    text
  }
  content #kind=dialogue #clear {
    speakerinfo {
      speakername #clear {
        text
      }
      speakerparen #clear {
        text
      }
    }
    text
  }
}
`;

export const VALUES = `store x = "plain"\n`;

export interface Cell {
  char: string;
  style: string;
}

export const script = (body: string, values = VALUES) =>
  `${LAYOUT}\n${values}\nscene start\n  ${body}\nend\n`;

export async function renderedBeat(source: string) {
  const [first] = await renderedBeats(source, 1);
  return first!;
}

export async function renderedBeats(source: string, count: number) {
  const harness = createHarness(source);
  if (harness.errors.length > 0) {
    harness.game.destroy();
    throw new Error(`fixture failed to compile: ${harness.errors.join("; ")}`);
  }
  await harness.ready;
  harness.jumpToFlow("start");
  harness.reset();
  const beats: Instructions[] = [];
  for (let i = 0; i < count; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    const beat = harness.nextBeat() as Instructions;
    await harness.display(beat, true);
    await flushMicrotasks();
    beats.push(beat);
  }
  harness.game.destroy();
  return beats.map((beat) => cellsIn(beat));
}

export async function renderedChoiceBeats(source: string, choice = 0) {
  const harness = createHarness(source);
  if (harness.errors.length > 0) {
    harness.game.destroy();
    throw new Error(`fixture failed to compile: ${harness.errors.join("; ")}`);
  }
  await harness.ready;
  harness.jumpToFlow("start");
  harness.reset();
  const nextBeat = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    const beat = harness.nextBeat() as Instructions;
    await harness.display(beat, true);
    await flushMicrotasks();
    return beat;
  };
  const menu = await nextBeat();
  harness.game.vm.choose(choice);
  const echo = await nextBeat();
  harness.game.destroy();
  return { menu: cellsIn(menu), echo: cellsIn(echo) };
}

function cellsIn(beat: Instructions) {
  const cellsOf = (target: string): Cell[] => {
    const cells: Cell[] = [];
    for (const event of beat.text?.[target] ?? []) {
      const style = (event.style ?? {}) as Record<string, unknown>;
      const classes = event.classes ?? [];
      const effects = (event.effects ?? []).map((effect) => effect.name);
      const decorations = String(style["text-decoration-line"] ?? "").split(" ");
      const styles = [
        classes.includes("bold") || style["text-weight"] === "700" ? "bold" : "",
        classes.includes("italic") || style["text-style"] === "italic" ? "italic" : "",
        classes.includes("underline") || decorations.includes("underline") ? "underline" : "",
        classes.includes("strikethrough") || decorations.includes("line-through") ? "strike" : "",
        style["text-align"] === "center" ? "centered" : "",
        style["white-space"] === "pre" ? "raw" : "",
        effects.includes("wavy") ? "wavy" : "",
        effects.includes("shaky") ? "shaky" : "",
      ].filter(Boolean);
      for (const char of event.text ?? "") {
        cells.push({ char, style: styles.sort().join(" ") });
      }
    }
    return cells;
  };
  return Object.assign(cellsOf, { beat });
}

export const show = (cells: Cell[]): string => {
  let out = "";
  let current = "";
  for (const { char, style } of cells) {
    if (style !== current) {
      out += (current ? "]" : "") + (style ? `[${style}: ` : "");
      current = style;
    }
    out += char;
  }
  return out + (current ? "]" : "");
};
