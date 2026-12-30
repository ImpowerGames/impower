import "../resizeObserverStub";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PreviewRoute } from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import { LoadSave } from "../../src/saves/SavesViews";
import { RouteList, type RouteListProps } from "../../src/route/RouteViews";
import {
  routeIcon,
  routeTitle,
  routeTogglesFrom,
  type RouteViewState,
} from "../../src/route/routeView";
import type { StartingValuesEvents } from "../../src/route/StartingValuesViews";

const URI = "file:///project/main.sd";

const at = (line: number) => ({
  uri: URI,
  range: {
    start: { line: line - 1, character: 0 },
    end: { line: line - 1, character: 0 },
  },
});

const route = (): PreviewRoute => ({
  start: { scene: "interrogation", location: at(4) },
  target: at(21),
  decisions: [{ kind: "forced", location: at(15), text: "trust > 3", verdict: true }],
});

const SAVE = {
  id: "s1",
  kind: "saved" as const,
  name: "Before the trial",
  scene: "interrogation",
  line: 4,
  time: 0,
  gone: false,
};

let host: HTMLElement | undefined;

const mount = (node: ComponentChild) => {
  host = document.body.appendChild(document.createElement("div"));
  act(() => render(node, host!));
  return host;
};

afterEach(() => {
  if (host) {
    act(() => render(null, host!));
  }
  host = undefined;
  document.body.replaceChildren();
  document.head.replaceChildren();
});

const state = (extra: Partial<RouteViewState> = {}): RouteViewState => ({
  route: route(),
  open: true,
  toggles: { pinned: true, played: true, auto: true, forced: true, clipped: true },
  tab: "route",
  pins: [],
  ...extra,
});

const listProps = (extra: Partial<RouteListProps> = {}): RouteListProps => ({
  state: state(),
  nameOf: () => "main",
  onClose: vi.fn(),
  onToggle: vi.fn(),
  onShowLine: vi.fn(),
  onChangePins: vi.fn(),
  onPinLastRun: vi.fn(),
  ...extra,
});

const escape = (target: EventTarget = document.body) => {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
};

const press = (target: Element) =>
  act(() => {
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  });

const valueEvents = (load: StartingValuesEvents["load"]): StartingValuesEvents => ({
  onSet: vi.fn(),
  onClear: vi.fn(),
  onForget: vi.fn(),
  onForgetAll: vi.fn(),
  onDraft: vi.fn(),
  onResetAll: vi.fn(),
  onSearch: vi.fn(),
  load,
});

describe("the route list, wherever it is mounted", () => {
  it("closes on Escape", () => {
    const props = listProps();
    mount(h(RouteList, props));
    escape();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves an Escape another control already handled, and one that cancels a starting value's draft", () => {
    const props = listProps({
      state: state({
        values: { start: "interrogation", values: {}, drafts: { trust: "2" }, unsaved: {}, search: "" },
      }),
    });
    const root = mount(h(RouteList, props));
    const handled = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    handled.preventDefault();
    act(() => {
      document.body.dispatchEvent(handled);
    });
    const row = root.appendChild(document.createElement("div"));
    row.className = "sv-row";
    row.dataset["key"] = "trust";
    escape(row);
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("listens for nothing while closed", () => {
    const props = listProps({ state: state({ open: false }) });
    mount(h(RouteList, props));
    escape();
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

describe("the route list's tabs, head and rows", () => {
  const withValues = (tab: "route" | "values" = "route") =>
    listProps({
      state: state({
        tab,
        values: { start: "interrogation", values: {}, drafts: {}, unsaved: {}, search: "" },
      }),
      onTab: vi.fn(),
      values: valueEvents(undefined),
    });
  const tabs = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>("[role='tab']")];
  const key = async (target: Element, name: string) => {
    act(() => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  };

  it.each(["route", "values"] as const)(
    "points each tab's aria-controls at a tabpanel labelled by that tab while the %s tab is shown",
    (shown) => {
      const root = mount(h(RouteList, withValues(shown)));
      const [route, values] = tabs(root);
      expect(route!.getAttribute("aria-selected")).toBe(String(shown === "route"));
      expect(values!.getAttribute("aria-selected")).toBe(String(shown === "values"));
      for (const tab of [route!, values!]) {
        const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
        expect(panel?.getAttribute("role")).toBe("tabpanel");
        expect(panel?.getAttribute("aria-labelledby")).toBe(tab.id);
        expect(panel?.hidden).toBe(tab.getAttribute("aria-selected") !== "true");
      }
    },
  );

  it("moves focus between the tabs with the arrow keys, Home and End, keeping one tab in the tab order", async () => {
    const root = mount(h(RouteList, withValues()));
    const [route, values] = tabs(root);
    route!.focus();
    await key(route!, "ArrowRight");
    expect(document.activeElement).toBe(values);
    expect(values!.tabIndex).toBe(0);
    expect(route!.tabIndex).toBe(-1);
    await key(values!, "ArrowLeft");
    expect(document.activeElement).toBe(route);
    await key(route!, "End");
    expect(document.activeElement).toBe(values);
    await key(values!, "Home");
    expect(document.activeElement).toBe(route);
  });

  it("selects the focused tab on Enter", async () => {
    const props = withValues();
    const root = mount(h(RouteList, props));
    const [, values] = tabs(root);
    values!.focus();
    await key(values!, "Enter");
    expect(props.onTab).toHaveBeenCalledWith("values");
  });

  it("labels the close button and closes the list from it", () => {
    const props = listProps();
    const root = mount(h(RouteList, props));
    const close = root.querySelector<HTMLButtonElement>("button[aria-label='Close the route']")!;
    act(() => close.click());
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("sizes its tabs, head and rows from the impower-ui tab, panel head and compact row tokens", () => {
    const root = mount(h(RouteList, withValues()));
    const head = root.querySelector("[data-panel-head]")!;
    expect(head.className.split(/\s+/)).toContain("h-[var(--panel-head-height)]");
    expect(head.contains(root.querySelector("[role='tablist']"))).toBe(true);
    expect(head.contains(root.querySelector("button[aria-label='Close the route']"))).toBe(true);
    for (const tab of tabs(root)) {
      expect(tab.className.split(/\s+/)).toContain("min-h-[var(--tab-height)]");
    }
    const entries = [...root.querySelectorAll("[data-route-entry]")];
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      const body = entry.querySelector("[data-route-text]")!.closest("div.relative")!;
      expect(body.className.split(/\s+/)).toContain("min-h-[var(--list-row-compact-height)]");
    }
  });

  it("keeps a choice row's pressable area to its text, leaving the kind icon and badge outside it", () => {
    const choiceRoute: PreviewRoute = {
      ...route(),
      decisions: [
        {
          kind: "auto",
          location: at(8),
          text: "Tell the truth.",
          meeting: 1,
          options: [
            { location: at(8), text: "Tell the truth.", offer: 0 },
            { location: at(9), text: "Lie.", offer: 1 },
          ],
        },
      ],
    };
    const root = mount(h(RouteList, listProps({ state: state({ route: choiceRoute }) })));
    const entry = root.querySelector("[data-route-entry][data-kind='auto']")!;
    const pressable = [...entry.querySelectorAll("button")].filter(
      (b) => !b.hasAttribute("data-route-line"),
    );
    expect(pressable).toHaveLength(1);
    expect(pressable[0]!.getAttribute("aria-expanded")).toBe("false");
    expect(pressable[0]!.textContent).toBe("Choice Tell the truth.");
    expect(pressable[0]!.contains(entry.querySelector("svg.route-icon"))).toBe(false);
    expect(pressable[0]!.contains(entry.querySelector("[data-route-badge]"))).toBe(false);
  });

  it("fades every route label's overflow with one 16px right-edge mask", () => {
    const choiceRoute: PreviewRoute = {
      ...route(),
      decisions: [
        ...route().decisions,
        {
          kind: "auto",
          location: at(8),
          text: "Tell the truth.",
          meeting: 1,
          options: [
            { location: at(8), text: "Tell the truth.", offer: 0 },
            { location: at(9), text: "Lie.", offer: 1 },
          ],
        },
      ],
    };
    const root = mount(h(RouteList, listProps({ state: state({ route: choiceRoute }) })));
    const labels = [...root.querySelectorAll<HTMLElement>("[data-route-text]")];
    expect(labels).toHaveLength(3);
    const masked = (element: Element) =>
      element.className
        .split(/\s+/)
        .filter((c) => c.includes("mask") || c.includes("fade-edge"));
    for (const label of labels) {
      expect(masked(label)).toEqual([
        "[mask-image:linear-gradient(to_left,transparent_0,#000_16px)]",
      ]);
      for (let up = label.parentElement; up && !up.hasAttribute("data-impower-ui"); up = up.parentElement) {
        expect(masked(up)).toEqual([]);
      }
    }
  });
});

describe("the Load a save menu, wherever it is mounted", () => {
  it("closes on a press outside it, and not on one inside it", () => {
    const onOpen = vi.fn();
    const root = mount(h(LoadSave, { saves: [SAVE], open: true, onOpen, onPick: vi.fn() }));
    press(root.querySelector(".sv-load-menu")!);
    expect(onOpen).not.toHaveBeenCalled();
    press(document.body);
    expect(onOpen).toHaveBeenCalledWith(false);
  });

  it("closes on Escape before the route list around it can", () => {
    const onClose = vi.fn();
    const onOpen = vi.fn();
    mount(
      h(
        RouteList,
        listProps({
          onClose,
          state: state({
            tab: "values",
            values: { start: "interrogation", values: {}, drafts: {}, unsaved: {}, search: "" },
          }),
          onTab: vi.fn(),
          values: valueEvents({ saves: [SAVE], open: true, onOpen, onPick: vi.fn() }),
        }),
      ),
    );
    expect(document.querySelector(".sv-load-menu")).not.toBeNull();
    const event = escape();
    expect(onOpen).toHaveBeenCalledWith(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it("listens for nothing while closed", () => {
    const onOpen = vi.fn();
    mount(h(LoadSave, { saves: [SAVE], open: false, onOpen, onPick: vi.fn() }));
    press(document.body);
    escape();
    expect(onOpen).not.toHaveBeenCalled();
  });
});

const placed = (line: number, offer = 1) => ({ uri: URI, line: line - 1, offer });

const TELL = placed(8);
const PHOTO = placed(10);
const LIE = placed(12);
const ELSEWHERE = placed(40);

type Decision = PreviewRoute["decisions"][number];

const menu = (extra: Partial<Decision>, played?: number, pinned?: number): Decision => ({
  kind: "auto",
  location: at(10),
  text: "Show the photograph.",
  meeting: 1,
  options: (
    [
      [8, "Tell the truth."],
      [10, "Show the photograph."],
      [12, "Lie."],
    ] as const
  ).map(([line, text]) => ({
    location: at(line),
    text,
    offer: 1,
    ...(line === played ? { played: true as const } : {}),
    ...(line === pinned ? { pinned: true as const } : {}),
  })),
  ...extra,
});

const followed = menu({ kind: "played", location: at(12), text: "Lie." }, 12);

const routeWith = (...decisions: Decision[]): PreviewRoute => ({ ...route(), decisions });

const FOLLOWED =
  "The preview takes the option you last played here. It is not pinned; pin it to make the preview take it every time.";

describe("played choices in the route list", () => {
  const list = (extra: Partial<RouteViewState>) => {
    const props = listProps({ state: state({ played: [LIE], ...extra }) });
    const root = mount(h(RouteList, props));
    return { root, onChangePins: vi.mocked(props.onChangePins) };
  };
  const button = (root: ParentNode, name: string) =>
    [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
  const click = (target: Element | null | undefined) => act(() => (target as HTMLElement).click());
  const toggles = (root: ParentNode) =>
    [...root.querySelectorAll<HTMLElement>(".route-toggle")].map((t) => [t.textContent, t.title]);
  const expand = (root: ParentNode) => click(root.querySelector("button[data-route-text]"));
  const sentence = (root: ParentNode) => root.querySelector(".route-pin-sentence")?.textContent;
  const rows = (root: ParentNode) =>
    [...root.querySelectorAll(".route-pin-option")].map((row) => [
      row.querySelector(".route-pin-option-text")?.textContent,
      row.querySelector(".route-pin-played")?.textContent ?? "",
      row.querySelector(".route-pin-taken")?.textContent ?? "",
    ]);
  const foot = (root: ParentNode) =>
    [...root.querySelectorAll(".route-list-foot button")].map((b) => b.textContent);
  const sentenceOf = (decision: Decision, kept: Partial<RouteViewState>) => {
    const { root } = list({ route: routeWith(decision), ...kept });
    if (!root.querySelector(".route-pin-control")) {
      expand(root);
    }
    const text = sentence(root);
    act(() => render(null, root));
    root.remove();
    host = undefined;
    return text;
  };

  it("draws five toggles in order, with their counts and hover text", () => {
    const { root } = list({
      route: routeWith(followed, menu({ kind: "pinned" }, undefined, 10), menu({}), menu({}), ...route().decisions),
    });
    expect(toggles(root)).toEqual([
      ["Pinned1", "Choices you pinned"],
      ["Played1", "Choices the preview takes because you last played them."],
      ["Auto2", "Choices the preview made where you have no pin"],
      ["Forced1", expect.stringContaining("forced")],
      ["Clipped0", expect.stringContaining("Loops")],
    ]);
    expect(
      [...root.querySelectorAll(".route-toggle svg")].map((icon) => icon.getAttribute("data-icon")),
    ).toEqual(["pinned", "played", "auto", "forced", "clipped"]);
  });

  it("reads a stored toggle set without Played as Played shown", () => {
    expect(routeTogglesFrom({ pinned: true, auto: false, forced: true, clipped: true })).toEqual({
      pinned: true,
      played: true,
      auto: false,
      forced: true,
      clipped: true,
    });
    expect(routeTogglesFrom({ played: false }).played).toBe(false);
  });

  it("hides Played entries while their toggle is off", () => {
    const { root } = list({
      route: routeWith(followed),
      toggles: { ...state().toggles, played: false },
    });
    expect(root.querySelector('[data-kind="played"][data-route-entry]')).toBeNull();
    expect(root.querySelector(".route-list-foot")?.textContent).toContain("1 hidden by the toggles");
  });

  it("marks a followed entry Played in the accent colour, collapsed, and opens to its sentence and tag", () => {
    const { root } = list({ route: routeWith(followed) });
    const entry = root.querySelector('[data-route-entry][data-kind="played"]')!;
    expect(entry.querySelector("[data-route-badge]")?.textContent).toBe("Played");
    expect(entry.querySelector("svg[data-icon='played']")?.closest(".text-accent")).not.toBeNull();
    expect(root.querySelector(".route-pin-control")).toBeNull();
    expand(root);
    expect(sentence(root)).toBe(FOLLOWED);
    expect(rows(root)).toEqual([
      ["Tell the truth.", "", ""],
      ["Show the photograph.", "", ""],
      ["Lie.", "played", "Taken"],
    ]);
  });

  it("keeps an entry whose played option was not taken in its own kind, collapsed, with the option tagged", () => {
    const { root } = list({ route: routeWith(menu({ playedNotFollowed: "route" }, 12)) });
    expect(root.querySelector("[data-route-badge]")?.textContent).toBe("Auto");
    expect(root.querySelector(".route-pin-control")).toBeNull();
    expand(root);
    expect(rows(root)[2]).toEqual(["Lie.", "played", ""]);
  });

  it("gives the reason a played option was not taken, naming only what the author's own state makes possible", () => {
    const left = menu({ playedNotFollowed: "route" }, 12);
    const start =
      'You last played "Lie." here. The preview takes "Show the photograph." because "Lie." does not reach line 21 without forcing a condition';
    expect(sentenceOf(left, {})).toBe(`${start}.`);
    expect(sentenceOf(left, { played: [LIE, ELSEWHERE] })).toBe(`${start} or leaving another played choice.`);
    expect(sentenceOf(left, { played: [LIE, ELSEWHERE], pins: [ELSEWHERE] })).toBe(
      `${start}, dropping a pin or leaving another played choice.`,
    );
    expect(sentenceOf(left, { pins: [ELSEWHERE] })).toBe(`${start} or dropping a pin.`);
  });

  it("says a pin takes priority, and that a search ran out", () => {
    expect(
      sentenceOf(
        menu({ kind: "pinned", location: at(8), text: "Tell the truth.", playedNotFollowed: "pin" }, 12, 8),
        { pins: [TELL] },
      ),
    ).toBe('You last played "Lie." here. Your pin on "Tell the truth." takes priority.');
    expect(sentenceOf(menu({ playedNotFollowed: "limit" }, 12), {})).toBe(
      'You last played "Lie." here. The preview found no route through it to line 21 within its search limit.',
    );
  });

  it("names the other option when the option taken was played too", () => {
    const both = menu(
      { kind: "pinned", location: at(8), text: "Tell the truth.", playedNotFollowed: "pin" },
      8,
      8,
    );
    both.options![2]!.played = true;
    expect(sentenceOf(both, { pins: [TELL], played: [TELL, LIE] })).toBe(
      'You last played "Lie." here. Your pin on "Tell the truth." takes priority.',
    );
  });

  it("gives a pin's own sentence first where a pin was not followed either", () => {
    const pin =
      "Previewing line 21, which can't be reached through your pin, so the preview took another option here. The pin still holds for other lines.";
    expect(sentenceOf(menu({ notFollowed: true, playedNotFollowed: "limit" }, 12, 8), { pins: [TELL] })).toBe(
      `${pin} You last played "Lie." here. The preview found no route through it to line 21 within its search limit.`,
    );
    expect(sentenceOf({ ...followed, notFollowed: true }, { pins: [TELL] })).toBe(`${pin} ${FOLLOWED}`);
  });

  it("tags both played options where two are due and the first was taken", () => {
    const { root } = list({
      played: [PHOTO, LIE],
      route: routeWith({
        ...menu({ kind: "played", playedNotFollowed: "route" }, 10),
        options: menu({}, 10).options!.map((option, i) => (i === 2 ? { ...option, played: true as const } : option)),
      }),
    });
    expand(root);
    expect(sentence(root)).toBe(FOLLOWED);
    expect(rows(root).map(([, tag]) => tag)).toEqual(["", "played", "played"]);
  });

  it("forgets one stop's played choice from its entry, and every one from the foot, leaving pins", () => {
    const { root, onChangePins } = list({
      route: routeWith(menu({ kind: "pinned", playedNotFollowed: "pin" }, 12, 10)),
      played: [LIE, ELSEWHERE],
      pins: [PHOTO],
      lastRun: 2,
    });
    expect(foot(root)).toEqual([
      "Pin the 2 choices from the last run",
      "Forget played choices",
      "Clear pins",
    ]);
    expand(root);
    expect(button(root, "Unpin")).toBeDefined();
    click(button(root, "Forget"));
    expect(onChangePins).toHaveBeenLastCalledWith({ played: { remove: [LIE] } });
    click(button(root, "Forget played choices"));
    expect(onChangePins).toHaveBeenLastCalledWith({ played: { removeAll: true } });
    click(button(root, "Clear pins"));
    expect(onChangePins).toHaveBeenLastCalledWith({ removeAll: true });
  });

  it("offers no Forget at a menu with no played choice, nor in the foot with none in the project", () => {
    const { root } = list({ route: routeWith(menu({})), played: [ELSEWHERE] });
    expand(root);
    expect(button(root, "Forget")).toBeUndefined();
    expect(foot(root)).toEqual(["Forget played choices"]);
    act(() => render(h(RouteList, listProps({ state: state({ route: routeWith(menu({})), played: [] }) })), root));
    expect(foot(root)).toEqual([]);
  });

  it("shows nothing of played choices when the host keeps none or the preview does not follow them", () => {
    const { root } = list({
      route: routeWith(followed, menu({ playedNotFollowed: "route" }, 12)),
      played: undefined,
      pins: [TELL],
    });
    expect(toggles(root).map(([text]) => text)).toEqual(["Pinned0", "Auto2", "Forced0", "Clipped0"]);
    for (const text of root.querySelectorAll("button[data-route-text]")) {
      click(text);
    }
    expect(root.textContent).not.toMatch(/played|forget/i);
    expect([...root.querySelectorAll(".route-pin-sentence")].map((s) => s.textContent)).toEqual(
      Array(2).fill(
        "The preview chose this option to reach line 21. It is not pinned; pin it to make the preview take it every time.",
      ),
    );
    expect(foot(root)).toEqual(["Clear pins"]);
  });

  it("orders the route button's icon failure, Forced, Clipped, Pinned, Played, none", () => {
    const [forced] = route().decisions;
    const clipped: Decision = { kind: "clipped", location: at(18), text: "", verdict: false, passes: 3 };
    const pinned = menu({ kind: "pinned" }, undefined, 10);
    const all = [menu({}), followed, pinned, clipped, forced!];
    const icons = all.map((_decision, i) =>
      routeIcon(state({ played: [LIE], route: routeWith(...all.slice(0, all.length - i)) })),
    );
    expect(icons).toEqual(["forced", "clipped", "pinned", "played", null]);
    expect(routeIcon(state({ played: [LIE], failure: { message: "No route" } }))).toBe("failure");
    expect(routeIcon(state({ route: routeWith(followed) }))).toBeNull();
    expect(routeTitle(state({ played: [LIE], route: routeWith(followed) }), () => "main")).toContain(
      "Your last played choices steered the route.",
    );
  });
});
