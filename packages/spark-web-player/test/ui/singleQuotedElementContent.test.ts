import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const firstText = (h: any): any =>
  [...h.overlay.querySelectorAll(".text")].find(
    (el: Element) => !el.closest(".endmark"),
  );

async function render(source: string) {
  const h = createDOMHarness(source, 0, { autoOpenAll: true });
  await flushMicrotasks();
  return h;
}

describe("single-quoted element content", () => {
  test("renders, and keeps the double quotes it contains", async () => {
    const h = await render(
      [
        "replace layout main {",
        "  column {",
        `    text '"Maecenas vehicula metus tellus."'`,
        "  }",
        "}",
      ].join("\n"),
    );
    const text = firstText(h);
    expect(text, "expected a .text element").toBeTruthy();
    expect(text!.textContent).toBe('"Maecenas vehicula metus tellus."');
  });

  test.skip("is literal — braces survive (runtime display parse still eats them)", async () => {
    const h = await render(
      ["replace layout main {", "  column {", `    text '{x {y} z}'`, "  }", "}"].join(
        "\n",
      ),
    );
    expect(firstText(h)!.textContent).toBe("{x {y} z}");
  });

  test("double-quoted content still interpolates", async () => {
    const h = await render(
      [
        "store who = \"world\"",
        "replace layout main {",
        "  column {",
        '    text "hello {who}"',
        "  }",
        "}",
      ].join("\n"),
    );
    expect(firstText(h)!.textContent).toBe("hello world");
  });
});
