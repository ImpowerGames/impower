import { describe, expect, test } from "vitest";
import { createHarness, flattenMessages, normalizeMessages } from "./harness/uiTestHarness";

const SCENE = `
scene start
  Rain falls.
end
`;

const KIND = `define view {
  price = 1
}
`;

const NAMED = `${KIND}
define view.main {
  price = 2
}
`;

async function shown(source: string) {
  const h = createHarness(source, 0, { reactive: true });
  await h.ready;
  expect(h.errors).toEqual([]);
  return { context: h.game.context as any, sent: flattenMessages(normalizeMessages(h.messages)) as any[] };
}

const createdNames = (sent: any[]) =>
  sent.filter((message) => message.method === "ui/create").map((message) => message.params.name);

describe("the layout `main` beside a kind the author names `view` (I-3861)", () => {
  test.each([
    ["the kind alone", KIND, { $default: { price: 1 } }],
    ["the kind and a definition named `main`", NAMED, { main: { price: 2 } }],
  ])("displays the same with %s", async (_label, defines, held) => {
    const plain = await shown(SCENE);
    const beside = await shown(`${defines}${SCENE}`);
    expect(createdNames(plain.sent)).toEqual(expect.arrayContaining(["main", "stage", "backdrop", "portrait"]));
    expect(createdNames(beside.sent)).toEqual(createdNames(plain.sent));
    expect(beside.context.view).toMatchObject(held);
    expect(beside.context.layout.main).toEqual(plain.context.layout.main);
  });
});
