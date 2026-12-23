import type { createHarness } from "./uiTestHarness";
import { wire } from "./wireMessages";

type Harness = ReturnType<typeof createHarness>;

interface Drawn {
  text: string;
  picture: string;
  hidden: boolean;
}

const wordsIn = (instructions: any[]): string => instructions.map((event) => event.text ?? "").join("");

const pictureIn = (instructions: any[], shown: string): string =>
  instructions.length === 0
    ? ""
    : instructions.reduce(
        (picture, event) => (event.control === "hide" ? "" : (event.content?.imageNames ?? picture)),
        shown,
      );

export function drawnElements(h: Harness): (target: string) => string[] {
  const ui = h.game.module.ui;
  const elements = new Map<string, Drawn>();
  const known = (id: string): Drawn => {
    let drawn = elements.get(id);
    if (!drawn) {
      drawn = { text: "", picture: "", hidden: false };
      elements.set(id, drawn);
    }
    return drawn;
  };
  let keepsContent = false;
  for (const { method, params } of wire(h.messages) as any[]) {
    if (method === "ui/begin-reconcile") {
      keepsContent = Boolean(params?.content);
    } else if (method === "ui/create" || method === "ui/update") {
      if (method === "ui/create" && !keepsContent) {
        elements.delete(params.element);
      }
      if (params.style && "display" in params.style) {
        known(params.element).hidden = params.style.display === "none";
      }
    } else if (method === "ui/write-text" || method === "ui/write-image") {
      const instructions = params.instructions ?? [];
      for (const id of params.elements ?? ui.findIds(params.target)) {
        if (method === "ui/write-text") {
          known(id).text = wordsIn(instructions);
        } else {
          known(id).picture = pictureIn(instructions, known(id).picture);
        }
      }
    }
  }
  return (target) =>
    ui.textElements(target).map(({ id }) => {
      const { text, picture, hidden } = known(id);
      return hidden ? "" : text || picture;
    });
}
