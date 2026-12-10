import type { Instructions } from "../../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks } from "./uiTestHarness";

const SCREEN = `layout main {
  action #clear {
    text
  }
  dialogue #clear {
    character_info {
      character_name #clear {
        text
      }
      character_parenthetical #clear {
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
  `${SCREEN}\n${values}\nscene start\n  ${body}\nend\n`;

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
  const animation = (harness.game.context as any)?.animation ?? {};
  const wavy = animation["wavy"]?.$name;
  const shaky = animation["shaky"]?.$name;
  harness.game.destroy();
  return beats.map((beat) => cellsIn(beat, wavy, shaky));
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
  harness.game.story.ChooseChoiceIndex(choice);
  const echo = await nextBeat();
  const animation = (harness.game.context as any)?.animation ?? {};
  const wavy = animation["wavy"]?.$name;
  const shaky = animation["shaky"]?.$name;
  harness.game.destroy();
  return { menu: cellsIn(menu, wavy, shaky), echo: cellsIn(echo, wavy, shaky) };
}

function cellsIn(beat: Instructions, wavy: unknown, shaky: unknown) {
  const cellsOf = (target: string): Cell[] => {
    const cells: Cell[] = [];
    for (const event of beat.text?.[target] ?? []) {
      const style = (event.style ?? {}) as Record<string, unknown>;
      const animations = String(style["animation_name"] ?? "").split(",");
      const decorations = String(style["text-decoration-line"] ?? "").split(" ");
      const styles = [
        style["text-weight"] === "700" ? "bold" : "",
        style["text-style"] === "italic" ? "italic" : "",
        decorations.includes("underline") ? "underline" : "",
        decorations.includes("line-through") ? "strike" : "",
        style["text-align"] === "center" ? "centered" : "",
        style["white-space"] === "pre" ? "raw" : "",
        typeof wavy === "string" && animations.includes(wavy) ? "wavy" : "",
        typeof shaky === "string" && animations.includes(shaky) ? "shaky" : "",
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
