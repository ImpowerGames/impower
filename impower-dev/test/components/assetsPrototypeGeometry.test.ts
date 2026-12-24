import type { WorkspaceCache } from "@impower/spark-editor-protocol/src/types";
import { h, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { atDesktop, inChromium, installBrowserStubs, setMedia, THEMES, type Theme } from "./geometryHarness";

beforeAll(installBrowserStubs);

const ui = await import("@impower/impower-ui/components");
const { default: Trail } = await import("../../src/modules/spark-editor/components/library-page/Trail");
const { default: AssetRowMenu, rowEntries } = await import("../../src/modules/spark-editor/components/assets/AssetRowMenu");
const { default: TopBar } = await import("../../src/modules/spark-editor/components/desktop-shell/TopBar");
const { default: AppMenu } = await import("../../src/modules/spark-editor/components/desktop-shell/AppMenu");
const { default: ShellRail } = await import("../../src/modules/spark-editor/components/desktop-shell/ShellRail");
const { default: LibraryPage } = await import("../../src/modules/spark-editor/components/library-page/LibraryPage");
const { default: workspace } = await import("../../src/modules/spark-editor/workspace/WorkspaceStore");
const { stateForRoute } = await import("../../src/modules/spark-editor/workspace/routes");

describe("Assets page parts against the Folio prototype (I-2415)", () => {
  it.each(THEMES)("N6: the Show as control in %s has no fill and no gap, so its second pill follows the first directly", async (theme) => {
    const measured = await inChromium(
      h(ui.ChoiceGroup, {
        size: "small",
        fill: "tint",
        name: "form",
        "aria-label": "Show as",
        options: [
          { value: "portrait", label: "Portrait" },
          { value: "image", label: "Image path" },
        ],
        value: "portrait",
        onValueChange: () => {},
      }),
      { width: 1440, theme },
      () => {
        const group = document.querySelector('[role="radiogroup"]')!;
        const pills = [...group.querySelectorAll("label")].map((label) => label.getBoundingClientRect());
        const box = group.getBoundingClientRect();
        return {
          fill: getComputedStyle(group).backgroundColor,
          firstInset: pills[0]!.x - box.x,
          between: pills[1]!.x - pills[0]!.right,
        };
      },
    );
    expect(measured).toEqual({ fill: "rgba(0, 0, 0, 0)", firstInset: 3, between: 0 });
  });

  it("21: the Face menu is 196 wide with a 1px border, 182px items and the check 12px from the item's end", async () => {
    const measured = await atDesktop(() => inChromium(
      h(
        ui.DropdownRoot,
        { open: true, onOpenChange: () => {} },
        h(ui.DropdownTrigger, { asChild: true }, h("button", { type: "button" }, "Face")),
        h(
          ui.DropdownContent,
          { class: "min-w-[196px]", align: "start" },
          h(
            ui.DropdownRadioGroup,
            { value: "happy", onValueChange: () => {}, label: "Face" },
            ["happy", "sad", "angry"].map((value) =>
              h(ui.DropdownRadioItem, { key: value, value, indicator: "end", size: "small" }, h(ui.DropdownItemText, {}, value)),
            ),
          ),
        ),
      ),
      { width: 1440 },
      () => {
        const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
        const box = menu.getBoundingClientRect();
        const item = menu.querySelector('[role="menuitemradio"]')!.getBoundingClientRect();
        const check = menu.querySelector('[role="menuitemradio"][aria-checked="true"] svg')!.getBoundingClientRect();
        return {
          width: box.width,
          border: getComputedStyle(menu).borderTopWidth,
          gutter: getComputedStyle(menu).scrollbarGutter,
          itemInset: item.x - box.x,
          itemWidth: item.width,
          checkFromEnd: item.right - check.right,
        };
      },
    ));
    expect(measured).toEqual({ width: 196, border: "1px", gutter: "auto", itemInset: 7, itemWidth: 182, checkFromEnd: 12 });
  });

  it("21: a menu too long for its room still scrolls, and its items keep one width while it does", async () => {
    const measured = await inChromium(
      h(
        ui.DropdownRoot,
        { open: true, onOpenChange: () => {} },
        h(ui.DropdownTrigger, { asChild: true }, h("button", { type: "button" }, "Many")),
        h(
          ui.DropdownContent,
          { class: "max-h-[160px] min-w-[196px]", align: "start" },
          Array.from({ length: 12 }, (_, index) => h(ui.DropdownItem, { key: index }, `Item ${index + 1}`)),
        ),
      ),
      { width: 1440 },
      async () => {
        const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
        const widths = () => [...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.getBoundingClientRect().width);
        const before = widths();
        menu.scrollTop = 200;
        await new Promise((done) => requestAnimationFrame(() => done(null)));
        return {
          scrolls: menu.scrollHeight > menu.clientHeight && menu.scrollTop > 0,
          steady: JSON.stringify(widths()) === JSON.stringify(before),
          sameWidth: new Set(before).size === 1,
        };
      },
    );
    expect(measured).toEqual({ scrolls: true, steady: true, sameWidth: true });
  });

  it("N11: the variant trigger's label starts 13px in and stands on a 19.2px line", async () => {
    const measured = await inChromium(
      h(ui.Button, { variant: "field", size: "field", class: "w-[169px]" }, h("span", { class: "[--fade:20px] fade-edge" }, "Happy"), h(ui.ChevronDownIcon, {})),
      { width: 1440 },
      () => {
        const button = document.querySelector("button")!.getBoundingClientRect();
        const label = document.querySelector("button span")!.getBoundingClientRect();
        return { x: label.x - button.x, top: +(label.y - button.y).toFixed(1), height: +label.height.toFixed(1) };
      },
    );
    expect(measured).toEqual({ x: 13, top: 9.4, height: 19.2 });
  });

  it("N7: the inspector subtitle stands on the prototype's 17.6px line, so the 68px head centres its title at 14.4px", async () => {
    const measured = await inChromium(
      h(ui.PanelHead, { size: "tall", titleSize: "sm", class: "px-2 py-0", title: "imani", subtitle: "Image Â· 3 variants" }),
      { width: 1440 },
      () => {
        const head = document.querySelector("[data-panel-head]")!.getBoundingClientRect();
        const title = document.querySelector("[data-panel-head] h2")!.getBoundingClientRect();
        const subtitle = document.querySelector("[data-panel-head] small")!.getBoundingClientRect();
        return { titleTop: +(title.y - head.y).toFixed(1), subtitle: +subtitle.height.toFixed(1) };
      },
    );
    expect(measured).toEqual({ titleTop: 14.4, subtitle: 17.6 });
  });

  it.each([
    ["inset", "the writing tools head", { size: "default", titleSize: "md" }, true, 62],
    ["open", "the inspector head", { size: "tall", titleSize: "sm", class: "px-2 py-0" }, true, 58],
    ["flush", "the search rail head", { size: "compact", edge: false, titleSize: "sm", class: "pr-1 pl-3.5" }, false, 14],
  ] as const)("N7: PanelHead spacing %s puts %s's title where the prototype's is", async (spacing, _head, props, start, titleX) => {
    const measured = await inChromium(
      h(ui.PanelHead, {
        ...props,
        spacing,
        title: "Search",
        start: start ? h(ui.Button, { variant: "quiet", size: "icon", "aria-label": "Close" }, h(ui.CloseIcon, {})) : undefined,
      }),
      { width: 1440 },
      () => {
        const head = document.querySelector("[data-panel-head]")!.getBoundingClientRect();
        return document.querySelector("[data-panel-head] h2")!.getBoundingClientRect().x - head.x;
      },
    );
    expect(measured).toBe(titleX);
  });

  it.each([
    ["mouse", false, 7, 33, 40],
    ["touch", true, 13.5, 46, 48],
  ] as const)("7: under a %s the trail's root glyph and summary sit where the rule puts them", async (_pointer, touch, glyph, summary, text) => {
    const measured = await inChromium(
      h(Trail, {
        label: "Images",
        icon: h(ui.ImageIcon, {}),
        summary: "99 files",
        crumbs: [],
        root: "images",
        parent: "images",
        onOpen: () => {},
      }),
      { width: touch ? 430 : 1440, layout: touch ? "phone" : "desktop", touch },
      () => {
        const nav = document.querySelector('nav[aria-label="Folder path"]')!.getBoundingClientRect();
        const svg = document.querySelector('nav[aria-label="Folder path"] button svg')!.getBoundingClientRect();
        const span = document.querySelector('nav[aria-label="Folder path"] [aria-current="location"]')!;
        const range = document.createRange();
        range.selectNodeContents(span);
        return {
          glyph: svg.x - nav.x,
          summary: span.getBoundingClientRect().x - nav.x,
          text: range.getBoundingClientRect().x - nav.x,
        };
      },
    );
    expect(measured).toEqual({ glyph, summary, text });
  });

  it.each([
    ["charcoal", "rgb(240, 239, 235)"],
    ["chalk", "rgb(32, 33, 35)"],
  ] as const)("N5: a tile's options dots are ink in %s while a row's stay muted", async (theme, ink) => {
    const measured = await inChromium(
      h(
        "div",
        {},
        h("div", { id: "tile" }, h(AssetRowMenu, { name: "imani", glyph: "sm", tone: "ink", entries: rowEntries({ kind: "file" }), onAction: () => {} })),
        h("div", { id: "row" }, h(AssetRowMenu, { name: "imani", entries: rowEntries({ kind: "file" }), onAction: () => {} })),
      ),
      { width: 1440, theme },
      () => ({
        tile: getComputedStyle(document.querySelector("#tile button svg")!).color,
        row: getComputedStyle(document.querySelector("#row button svg")!).color,
        muted: getComputedStyle(document.documentElement).getPropertyValue("--muted").trim(),
      }),
    );
    expect(measured.tile).toBe(ink);
    expect(measured.row).not.toBe(ink);
  });

  const topBarAt = async (collapsed: boolean) => {
    const state = stateForRoute(workspace.state.value as WorkspaceCache, "assets");
    workspace.state.value = {
      ...state,
      project: { ...state.project, name: "The Midnight Jukebox" },
      storage: { ...state.storage, status: "cached" },
    } as WorkspaceCache;
    return h(
      ui.SidebarLayout,
      {
        width: collapsed ? 76 : 190,
        defaultWidth: 76,
        minWidth: 190,
        maxWidth: 190,
        collapsedWidth: 76,
        onWidthChange: () => {},
        resizeLabel: "Resize sidebar",
        header: h(TopBar, {}),
        sidebar: h("nav", {}),
      },
      h("main", {}),
    );
  };

  const readTopBar = () => {
    const bar = document.querySelector("header")!;
    const box = (selector: string) => bar.querySelector(selector)?.getBoundingClientRect() ?? null;
    const status = bar.querySelector('[role="status"] button')!;
    return {
      mark: box('[aria-label="Spark Engine"] svg')?.x ?? null,
      name: box('input[aria-label="Project name"]')!.x,
      nameSize: getComputedStyle(bar.querySelector('input[aria-label="Project name"]')!).fontSize,
      status: status.getBoundingClientRect().x,
      statusSize: getComputedStyle(status).fontSize,
      search: box('button[aria-label="Search"]')?.x ?? null,
    };
  };

  it.each(THEMES)("N10: at 768 in %s the compact title bar keeps the name and status at 61 and shows Search only with the rail collapsed", async (theme) => {
    await setMedia((query) => query.includes("701px"));
    try {
      const collapsed = await inChromium(await topBarAt(true), { width: 768, theme, layout: "compact" }, readTopBar);
      const expanded = await inChromium(await topBarAt(false), { width: 768, theme, layout: "compact" }, readTopBar);
      expect(collapsed).toEqual({ mark: 31, name: 61, nameSize: "12px", status: 61, statusSize: "11px", search: 714 });
      expect(expanded).toEqual({ mark: 20, name: 61, nameSize: "12px", status: 61, statusSize: "11px", search: null });
    } finally {
      await setMedia(() => false);
    }
  });

  it.each(THEMES)("A6: at 1440 in %s the status starts 6px after the project name's box, as the prototype's project-status padding", async (theme) => {
    await setMedia((query) => query.includes("701px") || query.includes("1101px"));
    try {
      const desktop = await inChromium(await topBarAt(false), { width: 1440, theme, layout: "desktop" }, readTopBar);
      expect(desktop.status - desktop.name).toBe(6);
    } finally {
      await setMedia(() => false);
    }
  });

  it("N10: at 1440 the desktop title bar has no Search and keeps its 14px name", async () => {
    await setMedia((query) => query.includes("701px") || query.includes("1101px"));
    try {
      const desktop = await inChromium(await topBarAt(true), { width: 1440, layout: "desktop" }, readTopBar);
      expect(desktop.search).toBeNull();
      expect(desktop.nameSize).toBe("14px");
    } finally {
      await setMedia(() => false);
    }
  });
});

describe("Shared parts the Assets page shows against the Folio prototype (I-2441)", () => {
  const tabRow = (variant: "inline" | "page") =>
    h(
      "div",
      { style: "border-bottom:1px solid #d3d3d7;width:398px" },
      h(ui.Tabs, { panel: "panel", variant, iconLayout: "beside", scroll: variant === "inline", value: "images", onChange: () => {} }, [
        h(ui.Tab, { key: "images", value: "images" }, "Images"),
        h(ui.Tab, { key: "audio", value: "audio" }, "Audio"),
      ]),
    );

  const underline = () => {
    const list = document.querySelector('[role="tablist"]')!.getBoundingClientRect();
    const bar = document.querySelector('[role="tablist"] > [aria-hidden="true"]')!.getBoundingClientRect();
    return { height: bar.height, belowList: +(bar.bottom - list.bottom).toFixed(2) };
  };

  it.each([
    ["inline", 430, "chalk", true],
    ["inline", 1440, "charcoal", false],
    ["page", 430, "charcoal", true],
    ["page", 1440, "chalk", false],
  ] as const)("N9: the %s row's underline at %i in %s is 2px and sits 1px below the row, over its divider", async (variant, width, theme, touch) => {
    const measured = await inChromium(tabRow(variant), { width, theme, touch, layout: touch ? "phone" : "desktop" }, underline);
    expect(measured).toEqual({ height: 2, belowList: 1 });
  });

  const addMenu = () =>
    h(
      ui.DropdownRoot,
      { open: true, onOpenChange: () => {} },
      h(ui.DropdownTrigger, { asChild: true }, h("button", { type: "button" }, "Add")),
      h(
        ui.DropdownContent,
        { align: "end" },
        h(ui.DropdownItem, {}, h(ui.UploadIcon, {}), h(ui.DropdownItemText, { hint: "Into Images" }, "Upload files")),
        h(ui.DropdownItem, {}, h(ui.PencilIcon, {}), "Rename"),
      ),
    );

  it.each(THEMES)("A1(d): in %s a menu item is 13px text 12px after its 18px glyph, padded 10px 12px, with an 11px hint", async (theme) => {
    const measured = await inChromium(addMenu(), { width: 1440, theme }, () => {
      const [hinted, plain] = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      const style = getComputedStyle(hinted!);
      const glyph = hinted!.querySelector("svg")!.getBoundingClientRect();
      const label = hinted!.querySelector("[data-dropdown-item-text]")!.getBoundingClientRect();
      return {
        size: style.fontSize,
        padding: style.padding,
        glyph: glyph.width,
        gap: label.x - glyph.right,
        hint: getComputedStyle(hinted!.querySelector("small")!).fontSize,
        plainHeight: plain!.getBoundingClientRect().height,
      };
    });
    expect(measured).toEqual({ size: "13px", padding: "10px 12px", glyph: 18, gap: 12, hint: "11px", plainHeight: 44 });
  });

  it.each(THEMES)("A2: at 430 under touch in %s the wheel sheet has 16px top corners and the prototype's shadow above it", async (theme) => {
    const measured = await inChromium(h("div", { class: ui.wheelSheetVariants({}) }, "Face"), { width: 430, theme, touch: true, layout: "phone" }, () => {
      const style = getComputedStyle([...document.querySelectorAll("div")].pop()!);
      return { radius: style.borderRadius, shadow: style.boxShadow.split(", rgba").pop() };
    });
    expect(measured).toEqual({ radius: "16px 16px 0px 0px", shadow: "(0, 0, 0, 0.333) 0px -8px 24px 0px" });
  });

  const navItems = (variant: "rail" | "bar", width: string) =>
    h(
      "div",
      { style: `width:${width}` },
      h(ui.Tabs, { panel: "panel", variant, vertical: variant === "rail", iconLayout: variant === "rail" ? "beside" : "above", indicator: "none", value: "logic", onChange: () => {} }, [
        h(ui.Tab, { key: "logic", value: "logic", icon: ui.BookIcon }, "Story"),
        h(ui.Tab, { key: "assets", value: "assets", icon: ui.ArtIcon }, "Assets"),
      ]),
    );

  const navOffsets = () => {
    const tab = document.querySelector('[role="tab"]')!;
    const box = tab.getBoundingClientRect();
    const glyph = tab.querySelector("svg")!.getBoundingClientRect();
    const label = tab.querySelector(":scope > span:last-child")!.getBoundingClientRect();
    return { glyphTop: +(glyph.y - box.y).toFixed(2), glyph: glyph.width, labelTop: +(label.y - box.y).toFixed(2), labelLeft: +(label.x - box.x).toFixed(2) };
  };

  it.each(THEMES)("A3: at 768 in %s the compact rail centres a 20px glyph, 6px gap and 1.35 label as the prototype's", async (theme) => {
    const measured = await inChromium(navItems("rail", "65px"), { width: 768, theme, layout: "compact" }, navOffsets);
    expect({ glyphTop: measured.glyphTop, glyph: measured.glyph, labelTop: measured.labelTop }).toEqual({ glyphTop: 12.58, glyph: 20, labelTop: 38.58 });
  });

  it.each(THEMES)("A3: at 1440 in %s the rail's 20px glyph sits 13px in and its label 11px after it", async (theme) => {
    const measured = await inChromium(navItems("rail", "203px"), { width: 1440, theme }, navOffsets);
    expect({ glyph: measured.glyph, labelLeft: measured.labelLeft }).toEqual({ glyph: 20, labelLeft: 44 });
  });

  it.each(THEMES)("A4: at 430 under touch in %s the bottom navigation centres a 19px glyph over a 1.4 label as the prototype's", async (theme) => {
    const measured = await inChromium(navItems("bar", "430px"), { width: 430, theme, touch: true, layout: "phone" }, navOffsets);
    expect({ glyphTop: measured.glyphTop, glyph: measured.glyph, labelTop: measured.labelTop }).toEqual({ glyphTop: 12.09, glyph: 19, labelTop: 35.09 });
  });

  const assetsPage = () =>
    h(
      "div",
      { style: "height:600px;display:flex;flex-direction:column" },
      h(ui.TabbedPage, {
        title: "Assets",
        showTabs: false,
        tabs: [{ value: "page", label: "Assets", content: h("div", { "data-first-row": "", style: "height:120px" }) }],
        value: "page",
        onValueChange: () => {},
      }),
    );

  const firstRow = () => {
    const section = document.querySelector("section")!;
    return {
      top: document.querySelector("[data-first-row]")!.getBoundingClientRect().y - section.getBoundingClientRect().y,
      header: section.querySelector("header, h1") !== null,
      name: section.getAttribute("aria-label"),
    };
  };

  it.each([
    [1440, "desktop", "charcoal"],
    [820, "compact", "chalk"],
    [430, "phone", "charcoal"],
  ] as const)("I-2464: at %i (%s, %s) the Assets page draws no title bar and its first row starts the page", async (width, layout, theme) => {
    const after = await inChromium(assetsPage(), { width, theme, layout, touch: layout === "phone" }, firstRow);
    expect(after).toEqual({ top: 0, header: false, name: "Assets" });
  });

  it.each(THEMES)("A6: at 1440 in %s the rail's Saved locally starts 45px into its trigger, as the prototype's account trigger", async (theme) => {
    const measured = await inChromium(h("div", { style: "width:203px" }, h(AppMenu, {})), { width: 1440, theme }, () => {
      const trigger = document.querySelector("button")!;
      const walker = document.createTreeWalker(trigger, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode())) {
        if (node.textContent?.trim()) break;
      }
      const range = document.createRange();
      range.selectNodeContents(node!);
      return range.getBoundingClientRect().x - trigger.getBoundingClientRect().x;
    });
    expect(measured).toBe(45);
  });
});

describe("The Assets page's and app frame's last differences from the Folio prototype (I-2448)", () => {

  const menuBelow = (elevation?: "library") =>
    h(
      "div",
      { style: "padding:100px 400px" },
      h(
        ui.DropdownRoot,
        { open: true, onOpenChange: () => {} },
        h(ui.DropdownTrigger, { asChild: true }, h("button", { type: "button", style: "height:44px" }, "Add")),
        h(ui.DropdownContent, { align: "end", elevation }, h(ui.DropdownItem, {}, "Upload files")),
      ),
    );

  const menuShadow = () => getComputedStyle(document.querySelector('[role="menu"]')!).boxShadow.split(", rgba").pop();

  it.each(THEMES)("G1: in %s a dropdown at the library elevation casts the prototype's 0 8px 24px shadow at 0.267", async (theme) => {
    expect(await atDesktop(() => inChromium(menuBelow("library"), { width: 1440, theme }, menuShadow))).toBe("(0, 0, 0, 0.267) 0px 8px 24px 0px");
  });

  it.each(THEMES)("G1: in %s a dropdown that is not a library menu, such as the app menu, keeps the floating shadow", async (theme) => {
    expect(await atDesktop(() => inChromium(menuBelow(), { width: 1440, theme }, menuShadow))).toBe("(0, 0, 0, 0.4) 0px 12px 40px 0px");
  });

  const sheetLook = (elevation: "flat" | "menu", theme: Theme) =>
    inChromium(h("div", { class: ui.sheetVariants({ size: "auto", elevation }) }, "Add"), { width: 430, theme, touch: true, layout: "phone" }, () => {
      const style = getComputedStyle([...document.querySelectorAll("div")].pop()!);
      return { radius: style.borderRadius, shadow: style.boxShadow.split(", rgba").pop() };
    });

  it.each(THEMES)("G3: at 430 in %s a menu shown as a sheet has 16px top corners and the sheet's shadow", async (theme) => {
    expect(await sheetLook("menu", theme)).toEqual({ radius: "16px 16px 0px 0px", shadow: "(0, 0, 0, 0.333) 0px -8px 24px 0px" });
  });

  it.each(THEMES)("G3: at 430 in %s a dialog shown as a sheet stays flat with the card's corners", async (theme) => {
    expect(await sheetLook("flat", theme)).toEqual({ radius: "12px 12px 0px 0px", shadow: "none" });
  });

  const account = () => {
    const trigger = document.querySelector<HTMLElement>("aside > div:last-child button")!;
    const box = trigger.querySelector("span")!;
    const glyph = box.querySelector("svg")!.getBoundingClientRect();
    const footer = trigger.parentElement!.getBoundingClientRect();
    return {
      triggerHeight: trigger.getBoundingClientRect().height,
      footerHeight: footer.height,
      glyph: [glyph.width, glyph.height],
      fill: getComputedStyle(box).backgroundColor,
    };
  };

  const rail = (collapsed: boolean) =>
    h(
      "div",
      { class: "group/sidebar", "data-sidebar": collapsed ? "collapsed" : "expanded", style: `width:${collapsed ? 76 : 232}px;height:900px` },
      h(ShellRail, {}),
    );

  it.each([
    ["charcoal", "rgb(40, 42, 45)"],
    ["chalk", "rgb(245, 245, 246)"],
  ] as const)("G4-G6: at 1440 in %s the account trigger is 44 tall in a 62px footer, its box filled and its glyph 17px", async (theme, fill) => {
    await setMedia((query) => query.includes("701px") || query.includes("1101px"));
    try {
      const measured = await inChromium(rail(false), { width: 1440, theme }, account);
      expect(measured).toEqual({ triggerHeight: 44, footerHeight: 62, glyph: [17, 17], fill });
    } finally {
      await setMedia(() => false);
    }
  });

  it.each(THEMES)("G6, G10: at 768 in %s the footer is 52 tall and the collapsed rail's pills are 65 wide at x 5", async (theme) => {
    await setMedia((query) => query.includes("701px"));
    try {
      const measured = await inChromium(rail(true), { width: 768, theme, layout: "compact" }, () => ({
        footerHeight: document.querySelector("aside > div:last-child")!.getBoundingClientRect().height,
        triggerHeight: document.querySelector("aside > div:last-child button")!.getBoundingClientRect().height,
        pills: [...document.querySelectorAll('[role="tab"]')].map((tab) => {
          const box = tab.getBoundingClientRect();
          return [box.x, box.width];
        }),
      }));
      expect({ footerHeight: measured.footerHeight, triggerHeight: measured.triggerHeight, pills: measured.pills }).toEqual({
        footerHeight: 52,
        triggerHeight: 44,
        pills: [
          [5, 65],
          [5, 65],
          [5, 65],
          [5, 65],
        ],
      });
    } finally {
      await setMedia(() => false);
    }
  });

  it.each(THEMES)("at 1440 in %s the rail's Settings entry is the fourth of the top group, the same size as Story, Assets and Share, and the outline meets the footer", async (theme) => {
    await setMedia((query) => query.includes("701px") || query.includes("1101px"));
    try {
      const measured = await inChromium(rail(false), { width: 1440, theme }, () => {
        const tabs = [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
        const footer = document.querySelector("aside > div:last-child")!.getBoundingClientRect();
        const outline = document.querySelector("aside > [data-outline]")!.getBoundingClientRect();
        return {
          labels: tabs.map((tab) => tab.textContent!.trim().slice(0, tab.textContent!.trim().length / 2)),
          boxes: tabs.map((tab) => {
            const box = tab.getBoundingClientRect();
            return [box.x, box.width, box.height];
          }),
          gaps: tabs.slice(1).map((tab, i) => tab.getBoundingClientRect().top - tabs[i]!.getBoundingClientRect().bottom),
          navs: [...document.querySelectorAll("aside nav")].filter((nav) => nav.querySelector('[role="tab"]')).map((nav) => [nav.getAttribute("aria-label"), nav.querySelectorAll('[role="tab"]').length]),
          outlineMeetsFooter: outline.bottom === footer.top,
        };
      });
      expect(measured.labels).toEqual(["Story", "Assets", "Share", "Settings"]);
      expect(new Set(measured.boxes.map((box) => box.join()))).toHaveProperty("size", 1);
      expect(new Set(measured.gaps)).toHaveProperty("size", 1);
      expect(measured.navs).toEqual([["Story, Assets, Share and Settings", 4]]);
      expect(measured.outlineMeetsFooter).toBe(true);
    } finally {
      await setMedia(() => false);
    }
  });

  it.each(THEMES)("G7: at 1440 in %s the search glyph sits 13px inside the field and the Add button's glyph is 7px from its label", async (theme) => {
    await setMedia((query) => query.includes("701px") || query.includes("1101px"));
    try {
      const page = h(
        "div",
        { style: "width:1000px;height:600px;display:flex" },
        h(LibraryPage, { searchLabel: "Search images", query: "", onQueryChange: () => {}, newLabel: "Add", newMenu: null, bar: null, list: null }),
      );
      const measured = await inChromium(page, { width: 1440, theme }, () => {
        const field = document.querySelector("label")!;
        const add = [...document.querySelectorAll("button")].find((button) => button.textContent === "Add")!;
        const walker = document.createTreeWalker(add, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        range.selectNodeContents(walker.nextNode()!);
        return {
          searchInset: field.querySelector("svg")!.getBoundingClientRect().x - field.getBoundingClientRect().x,
          addGap: +(range.getBoundingClientRect().x - add.querySelector("svg")!.getBoundingClientRect().right).toFixed(2),
        };
      });
      expect(measured).toEqual({ searchInset: 14, addGap: 7 });
    } finally {
      await setMedia(() => false);
    }
  });

  it.each(THEMES)("G9: in %s the folder badge is filled at the prototype's 0.6", async (theme) => {
    const fill = await inChromium(h("div", { style: "width:192px;height:108px;position:relative" }, h(ui.FolderCover, { sources: ["cover.png"] })), { width: 1440, theme }, () =>
      getComputedStyle(document.querySelector("[data-folder-cover] > :last-child")!).backgroundColor,
    );
    expect(fill).toBe("rgba(0, 0, 0, 0.6)");
  });
  it.each(THEMES)("G18: in %s the row's play glyph is an 18px svg filled with its colour and not stroked", async (theme) => {
    const measured = await inChromium(h(ui.PlayButton, { name: "amb_rain" }), { width: 1440, theme }, () => {
      const glyph = document.querySelector("button svg")!;
      const style = getComputedStyle(glyph);
      return { size: glyph.getBoundingClientRect().width, fill: style.fill === style.color, stroke: style.stroke };
    });
    expect(measured).toEqual({ size: 18, fill: true, stroke: "none" });
  });
});

describe("Real menus and sheets at their elevations (I-2448)", () => {
  const TRIGGER = { top: 300, bottom: 344, left: 600, right: 644 };
  const MENU = { top: 0, left: 0, bottom: 150, right: 180 };
  const DESKTOP = (query: string) => query.includes("701px") || query.includes("1101px");

  const opened = async (node: VNode, phone: boolean) => {
    await setMedia(phone ? () => false : DESKTOP);
    const host = document.body.appendChild(document.createElement("div"));
    for (const [target, name, value] of [[window, "innerWidth", 1440], [window, "innerHeight", 900], [document.documentElement, "clientWidth", 1440], [document.documentElement, "clientHeight", 900]] as const) {
      Object.defineProperty(target, name, { configurable: true, value });
    }
    const floats = (element: Element) => element.getAttribute("role") === "menu" || element.hasAttribute("data-radix-popper-content-wrapper");
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return floats(this) ? MENU.right : 0;
    });
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return floats(this) ? MENU.bottom : 0;
    });
    const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const floating = this.getAttribute("role") === "menu" || this.hasAttribute("data-radix-popper-content-wrapper");
      const r = this.hasAttribute("aria-haspopup") ? TRIGGER : floating ? MENU : { top: 0, left: 0, bottom: 0, right: 0 };
      return { ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON: () => r } as DOMRect;
    });
    try {
      await act(async () => render(node, host));
      const trigger = host.querySelector<HTMLElement>("[aria-haspopup]");
      if (trigger && phone) {
        await act(async () => {
          trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", button: 0 }));
          trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
        });
      } else if (trigger) {
        trigger.focus();
        await act(async () => {
          trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        });
      }
      await act(async () => {
        await new Promise((done) => setTimeout(done, 300));
      });
      const wrapper = document.querySelector<HTMLElement>("[data-radix-popper-content-wrapper]");
      if (trigger && !phone && !wrapper) throw new Error("no menu opened from " + trigger.outerHTML.slice(0, 160));
      const y = wrapper ? Number(/translate\([-\d.]+px, ([-\d.]+)px\)/.exec(wrapper.style.transform)?.[1]) : NaN;
      return { y, markup: document.body.innerHTML };
    } finally {
      await act(async () => render(null, host));
      host.remove();
      document.body.innerHTML = "";
      spy.mockRestore();
      width.mockRestore();
      height.mockRestore();
      for (const [target, name] of [[window, "innerWidth"], [window, "innerHeight"], [document.documentElement, "clientWidth"], [document.documentElement, "clientHeight"]] as const) {
        delete (target as unknown as Record<string, unknown>)[name];
      }
      await setMedia(() => false);
    }
  };

  const menuLook = () => {
    const style = getComputedStyle(document.querySelector("[role=menu]")!);
    return { radius: style.borderRadius, shadow: style.boxShadow.split(", rgba").pop() };
  };

  const dialogLook = () => {
    const style = getComputedStyle(document.querySelector("[role=dialog]")!);
    return { radius: style.borderRadius, shadow: style.boxShadow.split(", rgba").pop() };
  };

  const addMenu = h(
    "div",
    { style: "width:1000px;height:600px;display:flex" },
    h(LibraryPage, { searchLabel: "Search images", query: "", onQueryChange: () => {}, newLabel: "Add", newMenu: h(ui.DropdownItem, {}, "Upload files"), bar: null, list: null }),
  );
  const rowMenu = h(AssetRowMenu, { name: "imani", entries: rowEntries({ kind: "file" }), onAction: () => {} });

  it.each([
    ["the Assets Add menu", addMenu],
    ["an asset row's menu", rowMenu],
  ] as const)("G1, G2: %s opens 6px below its trigger at the library elevation", async (_name, node) => {
    const { y, markup } = await opened(node, false);
    expect(y - TRIGGER.bottom).toBe(6);
    expect(await inChromium(markup, { width: 1440 }, menuLook)).toEqual({ radius: "12px", shadow: "(0, 0, 0, 0.267) 0px 8px 24px 0px" });
  });

  it("G1: the app menu keeps its 20px offset above its trigger and the floating shadow", async () => {
    const before = workspace.state.value;
    workspace.state.value = { ...before, screen: { ...before.screen, appMenuOpen: true } } as WorkspaceCache;
    try {
      const { y, markup } = await opened(h("div", { style: "width:203px" }, h(AppMenu, {})), false);
      expect(TRIGGER.top - (y + MENU.bottom)).toBe(20);
      expect(await inChromium(markup, { width: 1440 }, menuLook)).toEqual({ radius: "12px", shadow: "(0, 0, 0, 0.4) 0px 12px 40px 0px" });
    } finally {
      workspace.state.value = before;
    }
  });

  it.each(THEMES)("G3: at 430 in %s an asset row's menu opens as a sheet with the sheet's corners and shadow", async (theme) => {
    const { markup } = await opened(rowMenu, true);
    expect(await inChromium(markup, { width: 430, theme, touch: true, layout: "phone" }, dialogLook)).toEqual({ radius: "16px 16px 0px 0px", shadow: "(0, 0, 0, 0.333) 0px -8px 24px 0px" });
  });

  it.each(THEMES)("G3: at 430 in %s the editor's context menu, an action sheet, has the sheet's corners and shadow", async (theme) => {
    const sheet = h(ui.ActionSheet, { open: true, onOpenChange: () => {}, title: "Edit", items: [{ label: "Copy", onSelect: () => {} }] });
    const { markup } = await opened(sheet, true);
    expect(await inChromium(markup, { width: 430, theme, touch: true, layout: "phone" }, dialogLook)).toEqual({ radius: "16px 16px 0px 0px", shadow: "(0, 0, 0, 0.333) 0px -8px 24px 0px" });
  });

  it.each(THEMES)("G3: at 430 in %s a responsive dialog shown as a sheet keeps the card's corners and no shadow", async (theme) => {
    const dialog = h(ui.Dialog, { responsive: true, open: true, onOpenChange: () => {} }, h(ui.DialogTitle, {}, "Keep which copy?"), h("p", {}, "Both copies changed."));
    const { markup } = await opened(dialog, true);
    expect(await inChromium(markup, { width: 430, theme, touch: true, layout: "phone" }, dialogLook)).toEqual({ radius: "12px 12px 0px 0px", shadow: "none" });
  });
});

describe("Assets rows against the review (I-2717)", () => {
  const row = (kind: string, leading: Record<string, unknown>) =>
    h("div", { "data-kind": kind }, h(ui.ListRow, { size: "library", label: kind, description: "Modified just now · 16 kB", onClick: () => {}, ...leading }));
  const rows = h("div", { style: "width:600px" }, [
    row("folder", { icon: h(ui.FolderIcon, {}), trailing: h(ui.ChevronIcon, {}) }),
    row("image", { icon: h(ui.Thumbnail, { src: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", fit: "contain" }) }),
    row("sound", { control: h(ui.PlayButton, { name: "gull", playing: false, onClick: () => {} }) }),
    row("video", { icon: h(ui.VideoIcon, {}) }),
    row("text", { icon: h(ui.FileIcon, {}) }),
    row("font", { icon: h(ui.FileIcon, {}) }),
    row("other", { icon: h(ui.FileIcon, {}) }),
  ]);
  const heights = () =>
    Object.fromEntries([...document.querySelectorAll<HTMLElement>("[data-kind]")].map((el) => [el.dataset.kind, (el.firstElementChild as HTMLElement).getBoundingClientRect().height]));

  it.each([
    ["1440 with a mouse", { width: 1440, layout: "desktop" as const, touch: false }, 60],
    ["430 under touch", { width: 430, layout: "phone" as const, touch: true }, 62],
  ])("at %s every file type's row, the 44px picture's included, is the same height", async (_name, display, height) => {
    const measured = await inChromium(rows, display, heights);
    expect(measured).toEqual({ folder: height, image: height, sound: height, video: height, text: height, font: height, other: height });
  });

  it("at 1440 with a mouse no hover rule shows an available tile's select mark, and an active selection shows it", async () => {
    const tile = (selection: "available" | "active") =>
      h("div", { "data-selection": selection, style: "width:200px" }, h(ui.Tile, { media: null, label: "harbor", "aria-label": `Open image harbor ${selection}`, selection, selectLabel: "Select harbor", onClick: () => {} }));
    const measured = await inChromium(h("div", {}, [tile("available"), tile("active")]), { width: 1440 }, () => {
      const hoverRules: string[] = [];
      const resolved = (rule: CSSStyleRule): string => {
        let parent = rule.parentRule;
        while (parent && !(parent instanceof CSSStyleRule)) parent = parent.parentRule;
        return parent ? rule.selectorText.replace(/&/g, `:is(${resolved(parent as CSSStyleRule)})`) : rule.selectorText;
      };
      const visit = (rules: CSSRuleList) => {
        for (const rule of rules) {
          if (rule instanceof CSSStyleRule && rule.selectorText.includes(":hover")) hoverRules.push(resolved(rule));
          if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules.length) visit((rule as CSSGroupingRule).cssRules);
        }
      };
      for (const sheet of document.styleSheets) visit(sheet.cssRules);
      const mark = (selection: string) => document.querySelector(`[data-selection="${selection}"] label`)!;
      const unhovered = (selector: string) => selector.replace(/:hover/g, "");
      const reaches = (label: Element, selector: string) => {
        try {
          return label.matches(unhovered(selector)) || [...label.querySelectorAll("*")].some((element) => element.matches(unhovered(selector)));
        } catch {
          return false;
        }
      };
      return {
        hoverRulesOnAvailableMark: hoverRules.filter((selector) => reaches(mark("available"), selector)),
        availableOpacity: getComputedStyle(mark("available")).opacity,
        activeOpacity: getComputedStyle(mark("active")).opacity,
      };
    });
    expect(measured).toEqual({ hoverRulesOnAvailableMark: [], availableOpacity: "0", activeOpacity: "1" });
  });
});
