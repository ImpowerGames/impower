import type { WorkspaceCache } from "@impower/spark-editor-protocol/src/types";
import { compile } from "@tailwindcss/node";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { beforeAll, describe, expect, it } from "vitest";

let coarse = false;
const pointerLists: (() => void)[] = [];

beforeAll(() => {
  window.matchMedia = ((query: string) => {
    const listeners = new Set<() => void>();
    const pointer = query.includes("pointer: coarse");
    if (pointer) {
      pointerLists.push(() => listeners.forEach((listener) => listener()));
    }
    return {
      get matches() {
        return pointer && coarse;
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, listener: () => void) =>
        listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) =>
        listeners.delete(listener),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    };
  }) as unknown as typeof window.matchMedia;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const { default: PhoneTitleBar } =
  await import("../../src/modules/spark-editor/components/desktop-shell/PhoneTitleBar");
const { default: workspace } =
  await import("../../src/modules/spark-editor/workspace/WorkspaceStore");
const { stateForRoute } =
  await import("../../src/modules/spark-editor/workspace/routes");
const { default: problems } =
  await import("../../src/modules/spark-editor/workspace/problems/ProblemsStore");
const { WorkspaceConstants } =
  await import("../../src/modules/spark-editor/workspace/WorkspaceConstants");
const { DEVICE_STORAGE_COPY } =
  await import("../../src/modules/spark-editor/workspace/saveStatus");
const { renameProject } =
  await import("../../src/modules/spark-editor/components/desktop-shell/naming");
const { auditScan } =
  await import("../../../.agents/skills/drive-web-editor/audit-page.mjs");

const UI_PACKAGE = resolve(process.cwd(), "../packages/impower-ui");


const LONG_NAME =
  "The Extraordinarily Long Midnight Jukebox Story of Raffles X";

const markupOn = async (
  route: "story" | "assets",
  name = "The Midnight Jukebox",
  id = WorkspaceConstants.LOCAL_PROJECT_ID,
) => {
  const state = stateForRoute(workspace.state.value as WorkspaceCache, route);
  workspace.state.value = {
    ...state,
    project: { ...state.project, id, name },
    storage: { ...state.storage, status: "cached" },
  } as WorkspaceCache;
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(PhoneTitleBar, { scrolled: false }), host));
  const field = host.querySelector<HTMLInputElement>(
    'input[aria-label="Project name"]',
  );
  field?.setAttribute("value", field.value);
  const markup = host.innerHTML;
  await act(async () => render(null, host));
  host.remove();
  return markup;
};

type BarState = "assets" | "story" | "editing" | "naming";

const markupIn = async (barState: BarState) => {
  const route = barState === "assets" ? "assets" : "story";
  workspace.state.value = stateForRoute(
    workspace.state.value as WorkspaceCache,
    route,
  );
  workspace.layout.value = "phone";
  workspace.scriptMode.value = barState === "editing" ? "editing" : "reading";
  const host = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => render(h(PhoneTitleBar, { scrolled: false }), host));
    if (barState === "naming") {
      await act(async () =>
        host
          .querySelector<HTMLInputElement>('input[aria-label="Project name"]')!
          .focus(),
      );
    }
    return host.innerHTML;
  } finally {
    await act(async () => render(null, host));
    host.remove();
    workspace.scriptMode.value = "reading";
  }
};

const measureEdges = async (markup: string, width: number) => {
  const css = await stylesFor(markup);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width, height: 780 },
      isMobile: true,
      hasTouch: true,
    });
    await page.setContent(
      `<!doctype html><html data-theme="charcoal" data-layout="phone"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body style="margin:0">${markup}</body></html>`,
    );
    return await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>("[data-phone-title-bar]")!;
      const style = getComputedStyle(bar);
      const controls = [...bar.children].filter(
        (child) => getComputedStyle(child).position !== "absolute",
      );
      const last = controls.at(-1)!;
      const group = last.matches("button") ? null : last;
      const logo = bar.querySelector('[aria-label="Spark Engine"] svg');
      return {
        height: bar.getBoundingClientRect().height,
        inset: `${style.paddingLeft} ${style.paddingRight}`,
        gap: style.columnGap,
        groupGap: group ? getComputedStyle(group).columnGap : null,
        firstLeft: controls[0]!.getBoundingClientRect().x,
        lastRight: last.getBoundingClientRect().right,
        controlWidths: [...bar.querySelectorAll("button")]
          .slice(-2)
          .map((b) => b.getBoundingClientRect().width),
        search: (() => {
          const box = bar
            .querySelector('button[aria-label="Search"]')
            ?.getBoundingClientRect();
          return box ? box.x + box.width / 2 : null;
        })(),
        logoX: logo ? logo.getBoundingClientRect().x : null,
        labels: [...bar.querySelectorAll("button")].map((b) =>
          b.getAttribute("aria-label"),
        ),
      };
    });
  } finally {
    await browser.close();
  }
};

const stylesFor = async (markup: string) => {
  const compiler = await compile('@import "./src/style.css";', {
    base: UI_PACKAGE,
    onDependency: () => {},
  });
  const candidates = [...markup.matchAll(/class="([^"]*)"/g)].flatMap(
    (match) => match[1]!.replace(/&amp;/g, "&").split(/\s+/),
  );
  return compiler.build(candidates);
};

const measure = async (markup: string, width: number) => {
  const css = await stylesFor(markup);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width, height: 780 },
      isMobile: true,
      hasTouch: true,
    });
    await page.setContent(
      `<!doctype html><html data-theme="charcoal" data-layout="phone"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body style="margin:0">${markup}</body></html>`,
    );
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    return await page.evaluate(() => {
      const bar = document.querySelector("[data-phone-title-bar]")!;
      const box = (selector: string) =>
        bar.querySelector(selector)!.getBoundingClientRect();
      const centre = (label: string) => {
        const r = box(`button[aria-label="${label}"]`);
        return r.x + r.width / 2;
      };
      const input = bar.querySelector<HTMLInputElement>(
        'input[aria-label="Project name"]',
      )!;
      const name = input.getBoundingClientRect();
      const nameStyle = getComputedStyle(input);
      const status = box(".fade-edge-over");
      const statusStyle = getComputedStyle(
        bar.querySelector('[role="status"] button')!,
      );
      const statusRow = box('[role="status"]');
      const logo = box('[aria-label="Spark Engine"] svg');
      const logoBox = bar
        .querySelector('[aria-label="Spark Engine"]')!
        .parentElement!.getBoundingClientRect();
      return {
        logo: { x: logo.x, width: logo.width, height: logo.height },
        logoBox: { width: logoBox.width, height: logoBox.height },
        name: {
          x: name.x,
          right: name.right,
          height: name.height,
          font: `${nameStyle.fontSize}/${nameStyle.lineHeight}`,
          mask: nameStyle.maskImage,
          overflows: input.scrollWidth > input.clientWidth,
        },
        statusX: status.x,
        status: {
          font: `${statusStyle.fontSize}/${statusStyle.lineHeight}`,
          height: statusRow.height,
        },
        searchLeft: box('button[aria-label="Search"]').x,
        search: centre("Search"),
        menu: centre("App menu"),
      };
    });
  } finally {
    await browser.close();
  }
};

const rounded = (value: number) => Math.round(value * 10) / 10;

describe(
  "the phone title bar against the Folio prototype",
  () => {
    it.each([
      [430, "assets", 347, 398],
      [360, "assets", 277, 328],
      [430, "story", 347, 398],
      [360, "story", 277, 328],
    ] as const)(
      "at %ipx on %s, sits on one 10px inset with 7px gaps",
      async (width, route, search, menu) => {
        const bar = await measure(await markupOn(route), width);
        expect(bar.logoBox).toEqual({ width: 44, height: 44 });
        expect(bar.logo).toEqual({ x: 20, width: 24, height: 30 });
        expect(bar.name.x).toBe(61);
        expect(rounded(bar.name.height)).toBe(15.6);
        expect(bar.name.font).toBe("12px/15.6px");
        expect(bar.statusX).toBe(61);
        expect(bar.status.font).toBe("11px/15.4px");
        expect(rounded(bar.status.height)).toBe(15.4);
        expect([bar.search, bar.menu]).toEqual([search, menu]);
      },
      60000,
    );

    it.each([
      [430, "assets", "App menu"],
      [360, "assets", "App menu"],
      [430, "story", "App menu"],
      [360, "story", "App menu"],
      [430, "editing", "Done editing"],
      [360, "editing", "Done editing"],
      [430, "naming", "Keep the name"],
      [360, "naming", "Keep the name"],
    ] as const)(
      "at %ipx while %s, the bar keeps its 54px height and the one 10px inset with 7px gaps",
      async (width, barState, lastLabel) => {
        const bar = await measureEdges(await markupIn(barState), width);
        expect(bar.labels.at(-1)).toBe(lastLabel);
        expect(bar.height).toBe(54);
        expect(bar.inset).toBe("10px 10px");
        expect(bar.gap).toBe("7px");
        expect(bar.firstLeft).toBe(10);
        expect(bar.lastRight).toBe(width - 10);
        if (barState !== "naming") {
          expect(bar.groupGap).toBe("7px");
        }
        if (barState !== "editing") {
          expect(bar.logoX).toBe(20);
        }
        if (barState !== "naming") {
          expect(bar.search).toBe(width - 83);
          expect(bar.controlWidths).toEqual([44, 44]);
        }
      },
      60000,
    );

    it.each([
      [430, "assets", 347, 398],
      [360, "assets", 277, 328],
      [430, "story", 347, 398],
      [360, "story", 277, 328],
    ] as const)(
      "at %ipx on %s, a 60-character name fades on one line and leaves the buttons where they were",
      async (width, route, search, menu) => {
        const bar = await measure(await markupOn(route, LONG_NAME), width);
        expect(bar.name.x).toBe(61);
        expect(rounded(bar.name.height)).toBe(15.6);
        expect(bar.name.overflows).toBe(true);
        expect(bar.name.mask).toBe(
          "linear-gradient(to right, rgb(0, 0, 0) calc(100% - 24px), rgba(0, 0, 0, 0))",
        );
        expect(bar.name.right).toBeLessThanOrEqual(bar.searchLeft);
        expect([bar.search, bar.menu]).toEqual([search, menu]);
      },
      60000,
    );
  },
);

const withProblems = async <T>(run: () => Promise<T>) => {
  const at = { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } };
  await act(async () => {
    problems.diagnostics.value = {
      "file:///local/main.sd": [
        { range: at, severity: 1, message: "Cannot find character" },
        { range: at, severity: 2, message: "This sound is not in Assets yet" },
      ],
    } as typeof problems.diagnostics.value;
  });
  try {
    return await run();
  } finally {
    await act(async () => {
      problems.diagnostics.value = {};
    });
  }
};


const setCoarse = async (next: boolean) => {
  coarse = next;
  await act(async () => {
    pointerLists.forEach((fire) => fire());
  });
};

const withCoarse = async <T>(run: () => Promise<T>) => {
  await setCoarse(true);
  try {
    return await run();
  } finally {
    await setCoarse(false);
  }
};

const TARGETS = {
  status: '[role="status"] button',
  problems: 'button[data-tone="error"]',
} as const;

const probeTargets = async (markup: string, width: number) => {
  const css = await stylesFor(markup);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width, height: 780 },
      isMobile: true,
      hasTouch: true,
    });
    await page.setContent(
      `<!doctype html><html data-theme="charcoal" data-layout="phone"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body style="margin:0">${markup}<main style="height:600px"><button style="width:100%;height:100%">Content</button></main></body></html>`,
    );
    const scan = await page.evaluate(auditScan, {
      parts: ["targets"],
      coarse: true,
      minTarget: 44,
    });
    const header = (
      scan.targets as { where: string; name: string; hit: string }[]
    ).filter((target) => target.where.startsWith("header:"));
    const cdp = await page.context().newCDPSession(page);
    const { root } = await cdp.send("DOM.getDocument");
    const named = async (query: string) => {
      const { nodeId } = await cdp.send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: query,
      });
      if (!nodeId) return null;
      const { nodes } = await cdp.send("Accessibility.getPartialAXTree", {
        nodeId,
        fetchRelatives: false,
      });
      const node = nodes[0]!;
      const text = await page.locator(query).evaluate((el) => ({
        text: el.textContent!.trim(),
        title: el.getAttribute("title"),
      }));
      return {
        name: node.name?.value,
        description: node.description?.value,
        ...text,
      };
    };
    return {
      height: await page.evaluate(
        () => document.querySelector("header")!.getBoundingClientRect().height,
      ),
      nameField: await page.evaluate(
        () => !!document.querySelector('header input[aria-label="Project name"]'),
      ),
      name: await page.evaluate(() => {
        const text = document.querySelector<HTMLElement>("header [data-project-name]");
        return text
          ? { x: text.getBoundingClientRect().x, text: text.textContent }
          : null;
      }),
      hit: Object.fromEntries(header.map((target) => [target.name, target.hit])),
      status: (await named(TARGETS.status))!,
      problems: await named(TARGETS.problems),
    };
  } finally {
    await browser.close();
  }
};

const withDevice = async <T>(run: () => Promise<T>) => {
  await act(async () => {
    workspace.deviceStorage.value = {
      persisted: false,
      permission: "prompt",
      canPersist: true,
      install: null,
    };
  });
  try {
    return await run();
  } finally {
    await act(async () => {
      workspace.deviceStorage.value = null;
    });
  }
};

describe("the phone title bar's text controls", () => {
  it.each([
    [430, "assets"],
    [360, "assets"],
    [430, "story"],
    [360, "story"],
  ] as const)(
    "at %ipx on %s under touch, the audit's hit test finds the save status, the problem count and every other title bar control taking a tap anywhere in 44x44, and the name takes none",
    async (width, route) => {
      const bar = await withCoarse(() =>
        withProblems(async () => probeTargets(await markupOn(route), width)),
      );
      expect(bar.height).toBe(54);
      expect(bar.nameField).toBe(false);
      expect(bar.name).toEqual({ x: 61, text: "The Midnight Jukebox" });
      expect(bar.hit).toEqual({
        "Saved in this browser.": "44x44",
        "Show problems": "44x44",
        Search: "44x44",
        "App menu": "44x44",
      });
    },
    60000,
  );

  it("names the save status and the problem count by the words they show, with each title as the description", async () => {
    const bar = await withProblems(async () =>
      probeTargets(await markupOn("story"), 360),
    );
    expect(bar.status).toEqual({
      name: "Draft saved",
      description: "Saved in this browser.",
      text: "Draft saved",
      title: "Saved in this browser.",
    });
    expect(bar.problems).toEqual({
      name: "2 problems",
      description: "Show problems",
      text: "2 problems",
      title: "Show problems",
    });
  }, 60000);

  it("names the local save status with its storage marker when the browser has not agreed to keep the project", async () => {
    const bar = await withDevice(async () =>
      probeTargets(await markupOn("story"), 360),
    );
    expect(bar.status).toEqual({
      name: `Draft saved ${DEVICE_STORAGE_COPY.marker}`,
      description: "Saved in this browser.",
      text: "Draft saved",
      title: "Saved in this browser.",
    });
  }, 60000);

  it("names a Drive project's save status by the words it shows, with its action as the description", async () => {
    const bar = await probeTargets(
      await markupOn("story", "The Midnight Jukebox", "drive-file"),
      360,
    );
    expect(bar.status.text).not.toBe("");
    expect(bar.status.title).not.toBeNull();
    expect(bar.status).toEqual({
      name: bar.status.text,
      description: bar.status.title,
      text: bar.status.text,
      title: bar.status.title,
    });
  }, 60000);
});

describe("renaming the project from the phone title bar under touch", () => {
  it("shows the name as text until Rename project, then turns it into the focused name field with Done beside it", async () => {
    await setCoarse(true);
    workspace.state.value = {
      ...stateForRoute(workspace.state.value as WorkspaceCache, "story"),
    } as WorkspaceCache;
    workspace.state.value = {
      ...workspace.state.value,
      project: { ...workspace.state.value.project, name: "The Midnight Jukebox" },
      storage: { ...workspace.state.value.storage, status: "cached" },
    } as WorkspaceCache;
    const host = document.body.appendChild(document.createElement("div"));
    try {
      await act(async () => render(h(PhoneTitleBar, { scrolled: false }), host));
      expect(host.querySelector('input[aria-label="Project name"]')).toBeNull();
      expect(host.querySelector("[data-project-name]")?.textContent).toBe(
        "The Midnight Jukebox",
      );
      await act(async () => renameProject());
      const field = host.querySelector<HTMLInputElement>(
        'input[aria-label="Project name"]',
      );
      expect(field).not.toBeNull();
      expect(document.activeElement).toBe(field);
      expect(
        host.querySelector('button[aria-label="Keep the name"]'),
      ).not.toBeNull();
      await act(async () => field!.blur());
      expect(host.querySelector('input[aria-label="Project name"]')).toBeNull();
      expect(host.querySelector("[data-project-name]")).not.toBeNull();
    } finally {
      await act(async () => render(null, host));
      host.remove();
      await setCoarse(false);
    }
  });

  it.each([430, 360])(
    "at %ipx, a tap anywhere on the name field while renaming reaches the field, not the status or problem count's tap area",
    async (width) => {
      await setCoarse(true);
      workspace.state.value = {
        ...stateForRoute(workspace.state.value as WorkspaceCache, "story"),
      } as WorkspaceCache;
      workspace.state.value = {
        ...workspace.state.value,
        project: { ...workspace.state.value.project, name: "The Midnight Jukebox" },
        storage: { ...workspace.state.value.storage, status: "cached" },
      } as WorkspaceCache;
      const host = document.body.appendChild(document.createElement("div"));
      let markup = "";
      try {
        await withProblems(async () => {
          await act(async () => render(h(PhoneTitleBar, { scrolled: false }), host));
          await act(async () => renameProject());
          const field = host.querySelector<HTMLInputElement>(
            'input[aria-label="Project name"]',
          )!;
          field.setAttribute("value", field.value);
          markup = host.innerHTML;
        });
      } finally {
        await act(async () => render(null, host));
        host.remove();
        await setCoarse(false);
      }
      const css = await stylesFor(markup);
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({
          viewport: { width, height: 780 },
          isMobile: true,
          hasTouch: true,
        });
        await page.setContent(
          `<!doctype html><html data-theme="charcoal" data-layout="phone"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body style="margin:0">${markup}</body></html>`,
        );
        const hits = await page.evaluate(() => {
          const field = document.querySelector('header input[aria-label="Project name"]')!;
          const box = field.getBoundingClientRect();
          return [0.05, 0.25, 0.5, 0.75, 0.95].map((at) => {
            const hit = document.elementFromPoint(
              box.x + box.width * at,
              box.y + box.height / 2,
            );
            return hit === field;
          });
        });
        expect(hits).toEqual([true, true, true, true, true]);
      } finally {
        await browser.close();
      }
    },
    60000,
  );
});
