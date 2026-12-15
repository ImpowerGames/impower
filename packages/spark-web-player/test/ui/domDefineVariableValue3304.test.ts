import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";

function stylesheet(h: DOMHarness): string {
  return [...h.overlay.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");
}

function ruleBody(css: string, selector: string): string | undefined {
  const start = css.indexOf(`spark-web-player #game ${selector} {\n`);
  if (start < 0) return undefined;
  return css.slice(css.indexOf("{", start) + 1, css.indexOf("\n}", start));
}

async function play(source: string): Promise<DOMHarness> {
  const h = createDOMHarness(source, 0, { reactive: true });
  await h.ready;
  h.jumpTo("start");
  let beat = h.nextBeat();
  while (beat) {
    await h.display(beat, true);
    await flushMicrotasks(10);
    beat = h.nextBeat();
  }
  return h;
}

const SOURCE = (declarations: string) => `${declarations}

layout inventory {
  box.card { text "Rope" }
}

scene start
  [[open inventory]]
  You rummage through your pack.
end
`;

describe("a style value naming a variable is evaluated when the defines initialise (I-3304)", () => {
  test('`const radius = "8px"` with `define style.card { corner = radius }` gives the element an 8px corner', async () => {
    const h = await play(SOURCE('const radius = "8px"\n\ndefine style.card { corner = radius }'));
    const card = h.overlay.querySelector<HTMLElement>(".card");
    expect(card, h.overlay.innerHTML).not.toBeNull();
    const body = ruleBody(stylesheet(h), ".card");
    expect(body, stylesheet(h)).toBeDefined();
    expect(body).toMatch(/border-radius: 8px;/);
    expect(body).not.toMatch(/radius;/);
  });

  test("the written value gives the same rule as the constant", async () => {
    const variable = await play(SOURCE('const radius = "8px"\n\ndefine style.card { corner = radius }'));
    const written = await play(SOURCE('define style.card { corner = "8px" }'));
    expect(ruleBody(stylesheet(variable), ".card")).toEqual(ruleBody(stylesheet(written), ".card"));
  });
});
