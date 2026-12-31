import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";

function stylesheet(h: DOMHarness): string {
  return [...h.overlay.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");
}

function ruleBody(css: string, selector: string): string | undefined {
  const start = css.indexOf(`spark-web-player #game#game ${selector} {\n`);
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
  box.tile { text "Rope" }
}

scene start
  [[open inventory]]
  You rummage through your pack.
end
`;

describe("a style value naming a variable is evaluated when the defines initialise (I-3304)", () => {
  test('`const radius = "8px"` with `define style.tile { corner = radius }` gives the element an 8px corner', async () => {
    const h = await play(SOURCE('const radius = "8px"\n\ndefine style.inventory { (>> tile) { corner = radius } }'));
    const card = h.overlay.querySelector<HTMLElement>(".tile");
    expect(card, h.overlay.innerHTML).not.toBeNull();
    const body = ruleBody(stylesheet(h), ".tile");
    expect(body, stylesheet(h)).toBeDefined();
    expect(body).toMatch(/border-radius: 8px;/);
    expect(body).not.toMatch(/radius;/);
  });

  const FAMILY = (declarations: string) => `${declarations}

layout inventory {
  box.ledger_base { text "Rope" }
  box.ledger_child { text "Twine" }
}

scene start
  [[open inventory]]
  You rummage through your pack.
end
`;

  const rules = (h: DOMHarness) => ({
    base: ruleBody(stylesheet(h), ".ledger_base"),
    child: ruleBody(stylesheet(h), ".ledger_child"),
  });

  test("a parent style naming a constant gives the parent and child rules the written value gives", async () => {
    const variable = await play(
      FAMILY('const radius = "8px"\n\ndefine style.ledger_base { corner = radius }\ndefine style.ledger_child as ledger_base { text_color = "white" }'),
    );
    const written = await play(
      FAMILY('define style.ledger_base { corner = "8px" }\ndefine style.ledger_child as ledger_base { text_color = "white" }'),
    );
    expect(rules(written).base).toMatch(/border-radius: 8px;/);
    expect(rules(variable)).toEqual(rules(written));
  });

  test("a child style overriding its parent's written value with a constant gives the rules the written value gives", async () => {
    const variable = await play(
      FAMILY('const radius = "8px"\n\ndefine style.ledger_base { corner = "4px" }\ndefine style.ledger_child as ledger_base { corner = radius }'),
    );
    const written = await play(
      FAMILY('define style.ledger_base { corner = "4px" }\ndefine style.ledger_child as ledger_base { corner = "8px" }'),
    );
    expect(rules(written).child).toMatch(/border-radius: 8px;/);
    expect(rules(variable)).toEqual(rules(written));
  });

  test("the written value gives the same rule as the constant", async () => {
    const variable = await play(SOURCE('const radius = "8px"\n\ndefine style.inventory { (>> tile) { corner = radius } }'));
    const written = await play(SOURCE('define style.inventory { (>> tile) { corner = "8px" } }'));
    expect(ruleBody(stylesheet(variable), ".tile")).toEqual(ruleBody(stylesheet(written), ".tile"));
  });
});
