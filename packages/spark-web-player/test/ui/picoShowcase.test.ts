import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const SHOWCASE_URI = "inmemory:///main.sd";

const SHOWCASE_REL = join("docs", "sparkle", "pico-showcase.sd");

function findShowcase(): string {
  let dir = resolve(process.cwd());
  for (;;) {
    const candidate = join(dir, SHOWCASE_REL);
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`Could not locate ${SHOWCASE_REL} above ${process.cwd()}`);
    }
    dir = parent;
  }
}

const SHOWCASE = readFileSync(findShowcase(), "utf8");

function diagnose(source: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS },
    files: [
      {
        uri: SHOWCASE_URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({ textDocument: { uri: SHOWCASE_URI } });
  const messages: string[] = [];
  for (const docDiags of Object.values(result.program.diagnostics ?? {})) {
    for (const d of docDiags as any[]) {
      const msg =
        typeof d?.message === "string"
          ? d.message
          : (d?.message?.value ?? JSON.stringify(d));
      messages.push(msg);
    }
  }
  return messages;
}

describe("pico showcase example", () => {
  test("compiles with no diagnostics at any severity", () => {
    expect(diagnose(SHOWCASE)).toEqual([]);
  });

  test("renders visibly, with its Pico builtins realized in the DOM", async () => {
    const h = createDOMHarness(SHOWCASE, 0, { autoOpenAll: true });
    await h.ready;
    await h.preview(0);
    await flushMicrotasks(20);

    expect(h.overlay.querySelector(".layouts")?.getAttribute("style")).toContain(
      "opacity: 1",
    );

    for (const cls of ["container", "group", "grid"]) {
      const el = h.overlay.querySelector(`.${cls}`);
      expect(el, `expected a .${cls} element`).toBeTruthy();
      expect(el!.getAttribute("style") ?? "").not.toContain("display: none");
    }

    for (const variant of ["secondary", "contrast", "outline"]) {
      expect(
        h.overlay.querySelector(`.button.${variant}`),
        `expected a .button.${variant}`,
      ).toBeTruthy();
    }

    for (const tag of [
      "a", "button", "label", "ul", "li", "blockquote", "cite",
      "strong", "em",
      "h1", "h2", "h3", "h4", "h5", "h6",
      "small", "kbd", "sub", "sup",
      "table", "thead", "tbody", "tr", "th", "td",
      "article", "section", "header", "footer", "form", "fieldset", "legend",
      "details", "summary", "dialog", "progress",
    ]) {
      expect(h.overlay.querySelector(tag), `expected a <${tag}>`).toBeTruthy();
    }

    for (const type of [
      "text", "email", "search", "date", "time", "color", "file", "range",
      "checkbox", "radio",
    ]) {
      expect(
        h.overlay.querySelector(`input[type=${type}]`),
        `expected an input[type=${type}]`,
      ).toBeTruthy();
    }
    expect(
      h.overlay.querySelector("input[type=checkbox][role=switch]"),
    ).toBeTruthy();

    const select = h.overlay.querySelector("select") as HTMLSelectElement;
    expect(select.options.length).toBe(2);
    expect(select.options[0]?.textContent).toBe("Select…");
    expect(select.options[0]?.value).toBe("");
    expect(select.required).toBe(true);
    expect(select.value).toBe("");

    expect(h.overlay.querySelectorAll("table > thead > tr > th").length).toBe(8);
    expect(h.overlay.querySelectorAll("table > tbody > tr").length).toBe(3);
    expect(
      h.overlay.querySelectorAll('table > tbody > tr > th[scope="row"]').length,
    ).toBe(3);
    expect(h.overlay.querySelectorAll("table > tbody > tr > td").length).toBe(
      21,
    );

    expect(h.overlay.querySelectorAll(".button").length).toBeGreaterThanOrEqual(6);
    expect(h.overlay.querySelector(".button.outline.secondary")).toBeTruthy();
    expect(h.overlay.querySelector(".button.outline.contrast")).toBeTruthy();
    expect(h.overlay.querySelector("a.link.secondary")).toBeTruthy();
    expect(h.overlay.querySelector("a.link.contrast")).toBeTruthy();

    expect(h.overlay.querySelector("a")?.getAttribute("href")).toBe("#");
    expect(h.overlay.querySelector("details[open]")).toBeTruthy();
    const navMenu = h.overlay.querySelector(
      "details.menu",
    ) as HTMLDetailsElement;
    expect(navMenu, "expected the nav dropdown to be a details.menu").toBeTruthy();
    expect(navMenu.hasAttribute("open")).toBe(false);
    expect(navMenu.querySelector("summary")?.textContent).toBe("Theme");
    const progress = h.overlay.querySelector("progress") as HTMLProgressElement;
    expect(progress.getAttribute("max")).toBe("100");

    const firstName = h.overlay.querySelector(
      'input[aria-label="First name"]',
    ) as HTMLInputElement;
    expect(firstName, "expected an aria-labelled first-name input").toBeTruthy();
    expect(firstName.required).toBe(true);
    expect(
      (h.overlay.querySelector('input[aria-label="Email address"]') as
        | HTMLInputElement
        | null)?.required,
    ).toBe(true);

    expect(h.overlay.querySelector('input[aria-invalid="false"]')).toBeTruthy();
    expect(h.overlay.querySelector('input[aria-invalid="true"]')).toBeTruthy();
    expect(
      (h.overlay.querySelector("input[disabled]") as HTMLInputElement | null)
        ?.disabled,
    ).toBe(true);

    expect(h.overlay.querySelectorAll("small").length).toBeGreaterThanOrEqual(3);

    const figure = h.overlay.querySelector("figure") as HTMLElement;
    expect(figure, "expected a <figure>").toBeTruthy();
    const img = figure.querySelector("img") as HTMLImageElement;
    expect(img, "expected the picture to mount an <img>").toBeTruthy();
    expect(img.getAttribute("alt")).toBe("Minimal landscape");
    expect(figure.querySelector("figcaption")).toBeTruthy();

    const css = [...h.overlay.querySelectorAll("style")]
      .map((s) => s.textContent ?? "")
      .join("\n");
    expect(css).toContain(".input");

    for (const cls of ["underline", "strikethrough",
                       "deleted", "inserted", "highlight"]) {
      expect(
        h.overlay.querySelector(`.${cls}`),
        `expected an element with class ${cls}`,
      ).toBeTruthy();
    }


    const text = h.overlay.querySelector(".main")?.textContent ?? "";
    expect(text).toContain("Pico");
    expect(text).toContain("Heading");
    expect(text).toContain("Cell");

    expect(
      (h.overlay.querySelector('input[type="range"]') as HTMLInputElement).value,
    ).toBe("50");
    expect(
      (h.overlay.querySelector("progress") as HTMLProgressElement).getAttribute(
        "value",
      ),
    ).toBe("25");
  });

  test("@click buttons are made clickable and registered as handlers", async () => {
    const h = createDOMHarness(SHOWCASE, 0, { autoOpenAll: true });
    await h.ready;
    await h.preview(0);
    await flushMicrotasks(20);

    const byLabel = (label: string) =>
      [...h.overlay.querySelectorAll(".button")].find(
        (el) => (el.textContent ?? "").trim() === label,
      ) as HTMLElement | undefined;

    const registered = ((h.game as any).module.ui as any).elementTree._events?.["click"] ?? {};

    for (const label of ["Launch demo modal", "Cancel", "Confirm"]) {
      const el = byLabel(label);
      expect(el, `expected a "${label}" button`).toBeTruthy();
      expect(el!.hasAttribute("data-ui-handler")).toBe(true);
      expect(
        typeof registered[(el as any).__sdId],
        `expected a click handler registered for "${label}"`,
      ).toBe("function");
    }

    const plain = byLabel("Primary");
    expect(plain).toBeTruthy();
    expect(registered[(plain as any).__sdId]).toBeUndefined();
  });
});
