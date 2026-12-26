import type { GameAspectRatio } from "@impower/spark-engine/src/game/core/classes/messages/ResizeGameMessage";

export type AspectRatioChoice = GameAspectRatio | "auto";

export const ASPECT_RATIO_ROWS: readonly {
  value: AspectRatioChoice;
  name: string;
  hint: string;
}[] = [
  { value: "auto", name: "Auto", hint: "fill pane" },
  { value: "16:9", name: "16:9", hint: "Landscape" },
  { value: "4:3", name: "4:3", hint: "Landscape" },
  { value: "1:1", name: "1:1", hint: "Square" },
  { value: "3:4", name: "3:4", hint: "Portrait" },
  { value: "9:16", name: "9:16", hint: "Portrait" },
];

export const PAGE_FILLS_PANE = "The page fills the pane in Interactive Fiction";

export type ShownGameSize = { width: number; height: number };

export const shownGameSize = (
  size: ShownGameSize | null | undefined,
): string | null =>
  size && size.width > 0 && size.height > 0
    ? `${Math.round(size.width)}×${Math.round(size.height)}`
    : null;

export const aspectRatioName = (choice: AspectRatioChoice | null): string =>
  choice === "auto" ? "Auto" : (choice ?? "Free height");

export const aspectRatioButtonName = (
  choice: AspectRatioChoice | null,
  size: ShownGameSize | null | undefined,
): string => {
  const shown = shownGameSize(size);
  return `Game aspect ratio: ${aspectRatioName(choice)}${shown ? `, ${shown} pixels` : ""}`;
};
