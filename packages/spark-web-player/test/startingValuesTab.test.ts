import { act } from "preact/test-utils";
import "./resizeObserverStub";
import { pickTab, routeTabs, shownText } from "./routeListQueries";
import { afterEach, describe, expect, test } from "vitest";
import { MessageProtocol } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { SetRoutePinsMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import { SetRouteTogglesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SetRouteTogglesMessage";
import { SetStartingValuesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SetStartingValuesMessage";
import type { PreviewRoute } from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import type { PlayedValues } from "@impower/sparkdown/src/program/playedValues";
import type {
  StartingValueListing,
  StartingValues,
} from "@impower/sparkdown/src/program/startingValueLiterals";
import { GamePlayerController } from "../src/GamePlayerController";

const URI = "file://proj/main.sd";

const at = (line: number, uri = URI) => ({
  uri,
  range: {
    start: { line: line - 1, character: 0 },
    end: { line: line - 1, character: 0 },
  },
});

const exampleRoute = (): PreviewRoute => ({
  start: { scene: "interrogation", location: at(5) },
  target: at(20),
  decisions: [
    { kind: "auto", location: at(13), text: "Tell the truth.", meeting: 1 },
    { kind: "forced", location: at(18), text: "trust > 3", verdict: true },
  ],
  valuesStart: "interrogation",
});

const listing: StartingValueListing = {
  start: "interrogation",
  items: [
    { key: "param:hour", group: "parameters", name: "hour", first: "nil" },
    { key: "store:trust", group: "stores", name: "trust", first: "0", type: "number" },
    { key: "store:suspect", group: "stores", name: "suspect", first: '"Ana"', type: "string" },
    {
      key: "store:player",
      group: "stores",
      name: "player",
      first: '{ hp = 10 }',
      type: "table",
      fields: [
        { key: "store:player.hp", group: "stores", name: ".hp", first: "10", type: "number" },
      ],
    },
    { key: "visits:interrogation", group: "visits", name: "interrogation", first: "0", type: "number" },
    {
      key: `place:0:12:${URI}`,
      group: "visits",
      name: "Tell the truth.",
      uri: URI,
      line: 12,
      first: "0",
      type: "number",
    },
    { key: "seed", group: "randomization", name: "seed", first: "0", type: "number" },
  ],
};

const controllers: GamePlayerController[] = [];

function player() {
  const host = document.createElement("div");
  const viewport = document.createElement("div");
  const routeButton = document.createElement("div");
  const routeList = document.createElement("div");
  viewport.append(routeButton, routeList);
  host.append(viewport);
  document.body.append(host);
  const sent: any[] = [];
  host.addEventListener(MessageProtocol.event, (e) => {
    sent.push((e as CustomEvent).detail);
  });
  const controller = new GamePlayerController(host, {
    viewport,
    routeButton,
    routeList,
  } as any);
  (controller as any)._workerGame = {};
  (controller as any)._options = {
    workspace: "file://proj",
    startFrom: { file: URI, line: 19 },
  };
  const asked: [string, any][] = [];
  (controller as any).askWorkerGame = async (type: any, params: any) => {
    asked.push([type.method, params]);
    return type.method === "game/startingValueListing"
      ? { listing: { ...listing, start: params.start } }
      : {};
  };
  const previewed: any[] = [];
  (controller as any).updatePreview = async (...args: any[]) => {
    previewed.push(args);
    return true;
  };
  (controller as any)._program = { uri: URI, scripts: {} };
  controllers.push(controller);
  const report = (extra: Record<string, unknown> = {}) =>
    (controller as any).updateExecutionLabels({
      conditions: [],
      choices: [],
      state: "previewing",
      simulation: "success",
      route: exampleRoute(),
      ...extra,
    });
  const hostSends = async (values: StartingValues, played?: PlayedValues) =>
    (controller as any).handleSetStartingValues(
      SetStartingValuesMessage.type.request({ values, ...(played ? { played } : {}) }),
    );
  const hostAnswers = (method: string, ok = true) => {
    const request = sent.filter((m) => m.method === method).at(-1);
    window.dispatchEvent(
      new CustomEvent(MessageProtocol.event, {
        detail: ok
          ? { jsonrpc: "2.0", id: request.id, method, result: {} }
          : {
              jsonrpc: "2.0",
              id: request.id,
              method,
              error: { code: -1, message: "not kept" },
            },
      }),
    );
  };
  const open = () => {
    routeButton.querySelector<HTMLButtonElement>(".route-button")!.click();
  };
  const tabs = () =>
    routeTabs(routeList);
  const valuesTab = () => (tabs().length > 1 ? tabs()[1] : undefined);
  const rows = () => [...routeList.querySelectorAll<HTMLElement>(".sv-row")];
  const row = (key: string) =>
    routeList.querySelector<HTMLElement>(`.sv-row[data-key="${key}"]`)!;
  const input = (key: string) =>
    row(key).querySelector<HTMLInputElement>(".sv-input")!;
  const type = (key: string, text: string) => {
    const field = input(key);
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    input(key).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  };
  const badge = (key: string) =>
    row(key).querySelector<HTMLElement>(".sv-badge");
  const changes = () =>
    sent.filter((m) => m.method === "preview/changeStartingValues");
  return {
    controller,
    routeList,
    sent,
    asked,
    previewed,
    report,
    hostSends,
    hostAnswers,
    open,
    tabs,
    valuesTab,
    rows,
    row,
    input,
    type,
    badge,
    changes,
  };
}

async function onValuesTab(values: StartingValues = {}, played?: PlayedValues) {
  const p = player();
  await p.hostSends(values, played);
  p.report();
  p.open();
  await Promise.resolve();
  await Promise.resolve();
  pickTab(p.valuesTab()!);
  return p;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  for (const controller of controllers.splice(0)) {
    (controller as any)._routeState.open = false;
    controller.dispose();
  }
  document.body.replaceChildren();
});

const answer = (request: any, ok: boolean) =>
  window.dispatchEvent(
    new CustomEvent(MessageProtocol.event, {
      detail: ok
        ? { jsonrpc: "2.0", id: request.id, method: request.method, result: {} }
        : {
            jsonrpc: "2.0",
            id: request.id,
            method: request.method,
            error: { code: -1, message: "not kept" },
          },
    }),
  );

describe("the route panel's tabs", () => {
  test("a host that sends no starting values gets no Starting values tab", () => {
    const p = player();
    p.report();
    p.open();
    expect(p.tabs().map(shownText)).toEqual(["Route to line 20"]);
  });

  test("the Starting values tab counts the values set and names the route's scene's values", async () => {
    const p = await onValuesTab({
      interrogation: { "store:trust": "2" },
      other: { "store:trust": "5" },
    });
    expect(p.tabs().map(shownText)).toEqual([
      "Route to line 20",
      "Starting values1",
    ]);
    expect(p.valuesTab()!.getAttribute("aria-selected")).toBe("true");
    expect(p.asked).toContainEqual([
      "game/startingValueListing",
      { start: "interrogation" },
    ]);
    expect(
      [...p.routeList.querySelectorAll(".sv-group-head")].map(
        (h) => h.textContent,
      ),
    ).toEqual([
      "Parameters",
      "Stores",
      "Visitsbefore the scene starts",
      "Randomization",
    ]);
    expect(p.input("store:trust").value).toBe("2");
    expect(p.row("store:trust").hasAttribute("data-set")).toBe(true);
    expect(p.input("store:suspect").placeholder).toBe('"Ana"');
    expect(p.input("store:suspect").value).toBe("");
    expect(
      p.row(`place:0:12:${URI}`).querySelector(".sv-name")!.textContent,
    ).toBe("Tell the truth.· 13");
    expect(p.routeList.querySelector(".sv-status")!.textContent).toBe(
      "1 of 8 values set",
    );
  });

  test("the status line states no total until the program's listing arrives", async () => {
    const p = player();
    let deliver!: (result: unknown) => void;
    (p.controller as any).askWorkerGame = (type: any, params: any) =>
      type.method === "game/startingValueListing"
        ? new Promise((resolve) => {
            deliver = () => resolve({ listing: { ...listing, start: params.start } });
          })
        : Promise.resolve({});
    await p.hostSends({
      interrogation: { "store:trust": "2", seed: "7" },
    });
    p.report();
    p.open();
    await settle();
    pickTab(p.valuesTab()!);
    const status = p.routeList.querySelector(".sv-status");
    expect(status).not.toBeNull();
    expect(status!.textContent).toBe("");
    deliver(undefined);
    await settle();
    expect(p.routeList.querySelector(".sv-status")!.textContent).toBe(
      "2 of 8 values set",
    );
  });

  test("the tab the author chose goes to the host, and the panel opens on the one the host sends", async () => {
    const p = await onValuesTab();
    const told = p.sent.filter(
      (m) => m.method === "preview/didChangeRouteToggles",
    );
    expect(told.at(-1).params.tab).toBe("values");
    pickTab(p.tabs()[0]!);
    expect(p.routeList.querySelector(".sv-tab")).toBeNull();
    await (p.controller as any).handleSetRouteToggles(
      SetRouteTogglesMessage.type.request({ toggles: {}, tab: "values" }),
    );
    expect(p.routeList.querySelector(".sv-tab")).not.toBeNull();
  });

  test("the Route tab lists the decisions and the target line, with no start row", async () => {
    const p = await onValuesTab();
    pickTab(p.tabs()[0]!);
    expect(
      [...p.routeList.querySelectorAll("[data-route-entry]")].map(
        (e) => e.querySelector("[data-route-text]")!.textContent,
      ),
    ).toEqual([
      "Choice Tell the truth.",
      "Condition trust > 3 forced true",
      "Target line",
    ]);
  });

  test("a route whose tunnel ends at the target ends with the tunnel's entry", async () => {
    const p = player();
    await p.hostSends({});
    p.report({
      route: {
        start: { scene: "outer.visit", location: at(12) },
        target: at(14),
        decisions: [],
        valuesStart: "outer.visit",
        tunnelEnds: true,
      },
    });
    p.open();
    await Promise.resolve();
    await Promise.resolve();
    const entries = [...p.routeList.querySelectorAll("[data-route-entry]")];
    expect(entries.at(-1)!.querySelector("[data-route-text]")!.textContent).toBe(
      "Tunnel ends here, with nothing to return to in the preview",
    );
  });
});

describe("the Starting values tab", () => {
  test("an unset parameter reads nil in the warning colour, and the tab warns", async () => {
    const p = await onValuesTab();
    expect(p.input("param:hour").placeholder).toBe("nil");
    expect(p.input("param:hour").classList).toContain("unset");
    expect(p.badge("param:hour")!.dataset["status"]).toBe("warning");
    expect(p.badge("param:hour")!.getAttribute("aria-label")).toBe(
      "Unset, so it reads nil",
    );
    expect(
      p.valuesTab()!.querySelector(".sv-tab-icon")!.getAttribute("data-icon"),
    ).toBe("warning");
  });

  test("each value field is named by its value's name", async () => {
    const p = await onValuesTab();
    expect(p.input("param:hour").getAttribute("aria-label")).toBe("hour");
    expect(p.input("store:trust").getAttribute("aria-label")).toBe("trust");
    expect(p.input("store:player.hp").getAttribute("aria-label")).toBe(".hp");
  });

  test("each value row is a compact list row", async () => {
    const p = await onValuesTab();
    for (const r of p.rows()) {
      const body = r.querySelector(".sv-name")!.closest("div")!;
      expect(body.className).toContain(
        "min-h-[var(--list-row-compact-height)]",
      );
    }
  });

  test("a badge opens its message in a named popup, and Escape closes it with focus back on the badge", async () => {
    const p = await onValuesTab();
    const badge = p.badge("param:hour")!;
    const popup = () =>
      document.querySelector<HTMLElement>('[role="dialog"].sv-badge-popup');
    expect(badge.tagName).toBe("BUTTON");
    expect(popup()).toBeNull();
    badge.focus();
    await act(async () => {
      badge.click();
    });
    expect(popup()).not.toBeNull();
    expect(popup()!.getAttribute("aria-label")).toBe("Unset, so it reads nil");
    expect(popup()!.textContent).toBe("Unset, so it reads nil");
    expect(badge.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(badge);
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle();
    expect(popup()).toBeNull();
    expect(p.routeList.querySelector(".sv-tab")).not.toBeNull();
    expect(document.activeElement).toBe(badge);
  });

  test("in a player element, each value row is an impower-ui island and the badge popup opens inside the player, clear of its tooltip styles", async () => {
    const p = await onValuesTab();
    const player = document.createElement("spark-web-player");
    document.body.append(player);
    player.append(p.routeList.parentElement!.parentElement!);
    for (const r of p.rows()) {
      expect(r.hasAttribute("data-impower-ui")).toBe(true);
    }
    await act(async () => {
      p.badge("param:hour")!.click();
    });
    const popup = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(popup).not.toBeNull();
    expect(player.contains(popup)).toBe(true);
    expect(popup!.hasAttribute("data-impower-ui")).toBe(true);
    expect(popup!.classList.contains("sv-popup")).toBe(false);
  });

  test("hovering a badge while a value is being typed leaves the typing where it is", async () => {
    const p = await onValuesTab();
    const field = p.input("store:trust");
    field.focus();
    field.value = "3";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    const sentBefore = p.changes().length;
    const badge = p.badge("param:hour")!;
    const pointer = (type: string) => {
      const event = new Event(type);
      Object.defineProperty(event, "pointerType", { value: "mouse" });
      return event;
    };
    const popup = () =>
      document.querySelector<HTMLElement>('[role="dialog"].sv-badge-popup');
    await act(async () => {
      badge.dispatchEvent(pointer("pointerenter"));
    });
    expect(popup()).not.toBeNull();
    expect(document.activeElement).toBe(p.input("store:trust"));
    await act(async () => {
      badge.dispatchEvent(pointer("pointerleave"));
    });
    await settle();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(p.input("store:trust"));
    expect(p.input("store:trust").value).toBe("3");
    expect(p.changes().length).toBe(sentBefore);
  });

  test("a value set goes to the host, and is set once the host sends it back", async () => {
    const p = await onValuesTab();
    p.type("param:hour", '"nine"');
    expect(p.changes().at(-1).params).toEqual({
      start: "interrogation",
      changes: { "param:hour": '"nine"' },
    });
    p.hostAnswers("preview/changeStartingValues");
    await settle();
    await p.hostSends({ interrogation: { "param:hour": '"nine"' } });
    expect(p.input("param:hour").value).toBe('"nine"');
    expect(p.row("param:hour").hasAttribute("data-set")).toBe(true);
    expect(p.badge("param:hour")).toBeNull();
    const clear = p.row("param:hour").querySelector<HTMLElement>(".sv-clear")!;
    expect(clear.style.visibility).toBe("");
    expect(shownText(p.valuesTab()!)).toBe("Starting values1");
    expect(
      p.valuesTab()!.querySelector(".sv-tab-icon")!.getAttribute("data-icon"),
    ).toBe("sliders");
    expect(p.asked).toContainEqual([
      "game/setStartingValues",
      { values: { interrogation: { "param:hour": '"nine"' } } },
    ]);
    expect(p.previewed.at(-1).slice(1, 3)).toEqual([URI, 19]);
  });

  test("a value of another type warns and still goes to the host", async () => {
    const p = await onValuesTab({ interrogation: { "param:hour": "1" } });
    p.type("store:trust", '"high"');
    expect(p.changes().at(-1).params.changes).toEqual({
      "store:trust": '"high"',
    });
    expect(p.badge("store:trust")!.dataset["status"]).toBe("warning");
    expect(p.badge("store:trust")!.getAttribute("aria-label")).toBe(
      "trust starts as a number. This still applies.",
    );
  });

  test("a value that does not parse shows its error, is not sent, and the tab shows the error icon", async () => {
    const p = await onValuesTab();
    p.type("store:player", "{ found =");
    expect(p.changes()).toHaveLength(0);
    expect(p.input("store:player").value).toBe("{ found =");
    expect(p.badge("store:player")!.dataset["status"]).toBe("error");
    expect(p.badge("store:player")!.getAttribute("aria-label")).toBe(
      "Not a value yet: expected } to close the table. It isn't kept until it is one.",
    );
    expect(
      p.valuesTab()!.querySelector(".sv-tab-icon")!.getAttribute("data-icon"),
    ).toBe("error");
  });

  test("a change the host keeps without sending the values back reaches the worker and the preview", async () => {
    const p = await onValuesTab();
    p.type("store:trust", "2");
    p.hostAnswers("preview/changeStartingValues");
    await settle();
    await settle();
    expect(p.asked).toContainEqual([
      "game/setStartingValues",
      { values: { interrogation: { "store:trust": "2" } } },
    ]);
    expect(p.previewed.at(-1).slice(1, 3)).toEqual([URI, 19]);
    expect(p.input("store:trust").value).toBe("2");
    expect(p.badge("store:trust")).toBeNull();
  });

  test("Reset all clears values whose names left the script when no other value is set", async () => {
    const p = await onValuesTab({ interrogation: { "store:cells": "2" } });
    expect(p.row("store:cells").hasAttribute("data-unresolved")).toBe(true);
    const reset = p.routeList.querySelector<HTMLButtonElement>(".sv-reset")!;
    expect(reset.disabled).toBe(false);
    reset.click();
    expect(p.changes().at(-1).params.changes).toEqual({ "store:cells": null });
  });

  test("a change the host does not keep is put back, with its error badge", async () => {
    const p = await onValuesTab();
    p.type("store:trust", "2");
    expect(p.input("store:trust").value).toBe("2");
    p.hostAnswers("preview/changeStartingValues", false);
    await settle();
    expect(p.input("store:trust").value).toBe("");
    expect(p.badge("store:trust")!.dataset["status"]).toBe("error");
    expect(p.badge("store:trust")!.getAttribute("aria-label")).toBe(
      "Your change was not saved, so this is back to 0.",
    );
  });

  test("a change the host did not keep, answered before an earlier change was kept, shows the earlier value in its badge", async () => {
    const p = await onValuesTab();
    p.type("store:trust", "2");
    p.type("store:trust", "3");
    const [first, second] = p.changes();
    answer(second, false);
    await settle();
    answer(first, true);
    await settle();
    expect(p.input("store:trust").value).toBe("2");
    expect(p.badge("store:trust")!.getAttribute("aria-label")).toBe(
      "Your change was not saved, so this is back to 2.",
    );
  });

  test("text typed after a change shows its own error when that change is not kept", async () => {
    const p = await onValuesTab();
    p.type("store:trust", "2");
    p.type("store:trust", "{ found =");
    p.hostAnswers("preview/changeStartingValues", false);
    await settle();
    expect(p.input("store:trust").value).toBe("{ found =");
    expect(p.badge("store:trust")!.getAttribute("aria-label")).toBe(
      "Not a value yet: expected } to close the table. It isn't kept until it is one.",
    );
  });

  test("a change the host did not keep, answered after a later change to the field was kept, leaves the later one", async () => {
    const p = await onValuesTab();
    p.type("store:trust", "2");
    p.type("store:trust", "3");
    const [first, second] = p.changes();
    answer(second, true);
    await settle();
    await p.hostSends({ interrogation: { "store:trust": "3" } });
    answer(first, false);
    await settle();
    expect(p.input("store:trust").value).toBe("3");
    expect(p.badge("store:trust")).toBeNull();
    expect(p.row("store:trust").hasAttribute("data-set")).toBe(true);
    expect(shownText(p.valuesTab()!)).toBe("Starting values1");
  });

  test.each([["×"], ["Reset all"]])(
    "%s on a field holding text not kept puts back its first value",
    async (action) => {
      const p = await onValuesTab({ interrogation: { "store:trust": "2" } });
      p.type("store:trust", "{ unclosed");
      expect(p.badge("store:trust")!.dataset["status"]).toBe("error");
      (action === "×"
        ? p.row("store:trust").querySelector<HTMLElement>(".sv-clear")!
        : p.routeList.querySelector<HTMLElement>(".sv-reset")!
      ).click();
      p.hostAnswers("preview/changeStartingValues");
      await settle();
      await p.hostSends({});
      expect(p.input("store:trust").value).toBe("");
      expect(p.input("store:trust").placeholder).toBe("0");
      expect(p.badge("store:trust")).toBeNull();
    },
  );

  test("a value whose name left the script is listed apart with its warning, and × clears it", async () => {
    const p = await onValuesTab({
      interrogation: { "store:cells": "2", "visits:truth.ending": "1" },
    });
    const head = [...p.routeList.querySelectorAll(".sv-group-head")].at(-1)!;
    expect(head.textContent).toBe("No longer in the script");
    expect(p.row("store:cells").hasAttribute("data-unresolved")).toBe(true);
    expect(p.badge("visits:truth.ending")!.getAttribute("aria-label")).toBe(
      "No scene, branch or label is named truth.ending now, so this isn't used. × removes it.",
    );
    p.row("store:cells").querySelector<HTMLButtonElement>(".sv-clear")!.click();
    expect(p.changes().at(-1).params.changes).toEqual({ "store:cells": null });
  });

  test("every row has the same parts in every state, so no row moves", async () => {
    const p = await onValuesTab({
      interrogation: { "store:trust": "2", "store:gone": "1" },
    });
    p.type("store:suspect", "{ x =");
    p.type("store:player.hp", '"low"');
    const shapes = new Set(
      p.rows().map((r) =>
        [...r.querySelectorAll(".sv-name, .sv-field, .sv-input, .sv-slot, .sv-clear")]
          .map((c) => c.classList[0])
          .join(" "),
      ),
    );
    expect([...shapes]).toEqual(["sv-name sv-field sv-input sv-slot sv-clear"]);
    expect(p.row("store:trust").hasAttribute("data-set")).toBe(true);
    expect(p.badge("param:hour")!.dataset["status"]).toBe("warning");
    expect(p.badge("store:suspect")!.dataset["status"]).toBe("error");
    expect(p.badge("store:player.hp")!.dataset["status"]).toBe("warning");
    expect(p.badge("store:gone")!.dataset["status"]).toBe("warning");
    expect(p.routeList.querySelector(".sv-status")!.textContent).toBe(
      "2 of 8 values set",
    );
  });

  test("Reset all clears every value of the scene, and the search narrows the rows", async () => {
    const p = await onValuesTab({
      interrogation: { "store:trust": "2", seed: "7" },
    });
    p.routeList.querySelector<HTMLButtonElement>(".sv-reset")!.click();
    expect(p.changes().at(-1).params).toEqual({
      start: "interrogation",
      changes: { "store:trust": null, seed: null },
    });
    const search = p.routeList.querySelector<HTMLInputElement>(".sv-search")!;
    search.value = "tru";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    expect(p.rows().map((r) => r.dataset["key"])).toEqual([
      "store:trust",
      `place:0:12:${URI}`,
    ]);
  });
});

describe("the Starting values tab's fields", () => {
  test("a visit count or seed the field refuses is not sent, and what is kept stays", async () => {
    const p = await onValuesTab({
      interrogation: { [`place:0:12:${URI}`]: "1", seed: "7" },
    });
    p.type(`place:0:12:${URI}`, "-1");
    p.type("seed", "1.5");
    expect(p.changes()).toHaveLength(0);
    expect(p.badge(`place:0:12:${URI}`)!.dataset["status"]).toBe("error");
    expect(p.badge("seed")!.dataset["status"]).toBe("error");
    expect(p.routeList.querySelector(".sv-status")!.textContent).toBe(
      "2 of 8 values set",
    );
    p.input("seed").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(p.input("seed").value).toBe("7");
  });

  test("text a field holds in one scene does not show in another scene's field", async () => {
    const p = await onValuesTab({
      interrogation: {},
      other: { "param:hour": '"ten"' },
    });
    p.type("param:hour", '"unfinished');
    expect(p.input("param:hour").value).toBe('"unfinished');
    p.report({ route: { ...exampleRoute(), valuesStart: "other" } });
    await settle();
    expect(p.input("param:hour").value).toBe('"ten"');
    expect(p.badge("param:hour")).toBeNull();
  });

  test.each([
    ["its value", { "store:trust": "2" }, "2"],
    ["empty while unset", {}, ""],
  ])("Escape closes the panel when a field's text is back to %s", async (_, values, back) => {
    const p = await onValuesTab({ interrogation: values });
    const field = p.input("store:trust");
    field.value = "3";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    p.input("store:trust").value = back;
    p.input("store:trust").dispatchEvent(new Event("input", { bubbles: true }));
    p.input("store:trust").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(p.routeList.hidden).toBe(true);
  });

  test("Escape in a field that holds text not kept puts the field back, and the next Escape closes the panel", async () => {
    const p = await onValuesTab({ interrogation: { "store:trust": "2" } });
    const field = p.input("store:trust");
    field.value = "{ found =";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    p.input("store:trust").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(p.routeList.hidden).toBe(false);
    expect(p.input("store:trust").value).toBe("2");
    p.input("store:trust").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(p.routeList.hidden).toBe(true);
  });
});

describe("the Starting values tab after a run", () => {
  const GENERAL =
    "The value your last run brought into this scene. A value you set takes priority.";
  const SEED =
    "Random results go on from where your last run was when it entered this scene. A seed you set restarts the sequence.";
  const PLACE = `place:0:12:${URI}`;
  const played = (): PlayedValues => ({
    interrogation: {
      values: {
        "param:hour": '"nine"',
        "store:trust": "2",
        "visits:interrogation": "1",
        [PLACE]: "1",
        seed: "5",
      },
      draw: 3,
      turn: 4,
      visitedAt: { "visits:interrogation": 2, [PLACE]: 4 },
    },
  });
  type Tab = Awaited<ReturnType<typeof onValuesTab>>;

  const tag = (p: Tab, key: string) =>
    p.row(key).querySelector<HTMLElement>(".sv-played");
  const clear = (p: Tab, key: string) =>
    p.row(key).querySelector<HTMLButtonElement>(".sv-clear")!;
  const status = (p: Tab) => p.routeList.querySelector(".sv-status")!.textContent;
  const button = (p: Tab, text: string) =>
    [...p.routeList.querySelectorAll<HTMLButtonElement>("footer button")].find(
      (b) => b.textContent === text,
    );
  const follow = async (p: Tab, followPlayed: boolean) => {
    await (p.controller as any).handleSetRoutePins(
      SetRoutePinsMessage.type.request({ pins: [], followPlayed }),
    );
    await settle();
  };
  const runEnds = (p: Tab, playedValues: unknown) =>
    (p.controller as any).runEnded({ playedValues }) as Promise<unknown>;
  const look = (p: Tab, key: string) => ({
    text: p.input(key).value,
    played: p.row(key).hasAttribute("data-played"),
    set: p.row(key).hasAttribute("data-set"),
    tag: tag(p, key)?.textContent ?? null,
    clear: clear(p, key).style.visibility === "hidden" ? null : clear(p, key).title,
  });
  const UNSET = { text: "", played: false, set: false, tag: null, clear: null };

  test("Escape drops text typed back to the played value, and Enter sets it", async () => {
    const p = await onValuesTab({}, played());
    const typeBack = () => {
      for (const text of ["20", "2"]) {
        const field = p.input("store:trust");
        field.value = text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    const press = (key: string) =>
      p.input("store:trust").dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true }),
      );
    typeBack();
    press("Escape");
    expect(p.routeList.hidden).toBe(false);
    press("Enter");
    await settle();
    expect(p.changes()).toEqual([]);
    expect(look(p, "store:trust").played).toBe(true);
    typeBack();
    press("Enter");
    await settle();
    expect(look(p, "store:trust")).toMatchObject({ text: "2", set: true, tag: null });
  });

  test.each([
    ["a run brought", {}, { "store:player": "{ hp = 4, mp = 2 }" }],
    ["you set", { "store:player": "{ hp = 4, mp = 2 }" }, { "store:player": "{ hp = 7 }" }],
  ])("a field of a table %s reads that table's value in grey, and its own first value once the table is unset", async (_, values, brought) => {
    const p = await onValuesTab({ interrogation: values }, { interrogation: { values: brought } });
    expect(look(p, "store:player.hp")).toEqual(UNSET);
    expect(p.input("store:player.hp").placeholder).toBe("4");
    for (const _press of [...Object.keys(values), "forget"]) {
      clear(p, "store:player").click();
      await settle();
    }
    expect(look(p, "store:player")).toEqual(UNSET);
    expect(p.input("store:player.hp").placeholder).toBe("10");
  });

  test("a change to a field of a played table that is not kept goes back to that table's value", async () => {
    const p = await onValuesTab({}, { interrogation: { values: { "store:player": "{ hp = 4, mp = 2 }" } } });
    p.type("store:player.hp", "9");
    p.hostAnswers("preview/changeStartingValues", false);
    await settle();
    expect(p.badge("store:player.hp")!.getAttribute("aria-label")).toBe(
      "Your change was not saved, so this is back to 4.",
    );
  });

  test("played values whose names left the script have no row, and can still be forgotten", async () => {
    const p = await onValuesTab({}, { interrogation: { values: { "store:gone": "1" }, draw: 0, turn: 3 } });
    expect(p.rows().some((r) => r.hasAttribute("data-played"))).toBe(false);
    expect(button(p, "Reset all")!.disabled).toBe(false);
    button(p, "Forget played values")!.click();
    expect(p.changes().at(-1).params).toMatchObject({ start: "interrogation", forgetAll: true });
  });

  test("marks each played row, counts them, and leaves a row the run brought no value for as it was", async () => {
    const p = await onValuesTab({}, played());
    for (const [key, text] of Object.entries(played()["interrogation"]!.values)) {
      expect(look(p, key), key).toEqual({
        text,
        played: true,
        set: false,
        tag: "played",
        clear: "Forget",
      });
      expect(clear(p, key).getAttribute("aria-label"), key).toMatch(/^Forget /);
    }
    expect(look(p, "store:suspect")).toEqual(UNSET);
    expect(p.badge("param:hour")).toBeNull();
    expect(p.input("param:hour").classList).not.toContain("unset");
    expect(
      p.valuesTab()!.querySelector(".sv-tab-icon")!.getAttribute("data-icon"),
    ).toBe("sliders");
    expect(shownText(p.valuesTab()!)).toBe("Starting values5");
    expect(status(p)).toBe("0 set, 5 played, of 8 values");
  });

  test.each([
    ["a parameter", "param:hour", {}, GENERAL],
    ["a store", "store:trust", {}, GENERAL],
    ["the seed", "seed", {}, SEED],
    [
      "a scene visited turns before",
      "visits:interrogation",
      {},
      `Visited 1 time, 2 turns before this scene. ${GENERAL}`,
    ],
    [
      "a scene visited once a turn before",
      "visits:interrogation",
      { visitedAt: { "visits:interrogation": 3 } },
      `Visited 1 time, 1 turn before this scene. ${GENERAL}`,
    ],
    [
      "an option taken on the turn the scene starts",
      PLACE,
      { values: { [PLACE]: "3" } },
      `Visited 3 times, on the turn this scene starts. ${GENERAL}`,
    ],
    ["a count whose turn is not known", PLACE, { visitedAt: {} }, GENERAL],
  ])("says on its field and its tag what a played row is, for %s", async (_, key, extra, words) => {
    const p = await onValuesTab(
      {},
      { interrogation: { ...played()["interrogation"]!, ...extra } },
    );
    expect(p.input(key).title).toBe(words);
    expect(tag(p, key)!.title).toBe(words);
  });

  test("a value set over a played one looks as set, and its × says the played one applies again", async () => {
    const p = await onValuesTab({ interrogation: { "store:trust": "-1", "store:suspect": '"Bo"' } }, played());
    expect(look(p, "store:trust")).toEqual({
      text: "-1",
      played: false,
      set: true,
      tag: null,
      clear: "Clear, and the played value applies again",
    });
    expect(p.input("store:trust").title).toBe("");
    expect(look(p, "store:suspect")).toMatchObject({ set: true, clear: "Clear" });
    expect(status(p)).toBe("2 set, 4 played, of 8 values");
    clear(p, "store:trust").click();
    expect(p.changes().at(-1).params).toEqual({
      start: "interrogation",
      changes: { "store:trust": null },
    });
    p.hostAnswers("preview/changeStartingValues");
    await settle();
    expect(look(p, "store:trust")).toMatchObject({ text: "2", tag: "played", clear: "Forget" });
  });

  test("× on a played row forgets its value, and the scene is previewed again without it", async () => {
    const p = await onValuesTab({}, played());
    clear(p, "param:hour").click();
    expect(p.changes().at(-1).params).toEqual({
      start: "interrogation",
      changes: {},
      forget: ["param:hour"],
    });
    expect(look(p, "param:hour")).toEqual(UNSET);
    expect(p.badge("param:hour")!.getAttribute("aria-label")).toBe("Unset, so it reads nil");
    p.hostAnswers("preview/changeStartingValues");
    await settle();
    const told = p.asked.filter(([method]) => method === "game/setStartingValues").at(-1)![1];
    expect(told.played["interrogation"].values).not.toHaveProperty("param:hour");
    expect(told.played["interrogation"].values).toHaveProperty("store:trust", "2");
    expect(p.previewed.at(-1).slice(1, 3)).toEqual([URI, 19]);
  });

  test("a forget the host does not keep goes back, with its error badge", async () => {
    const p = await onValuesTab({}, played());
    clear(p, "store:trust").click();
    p.hostAnswers("preview/changeStartingValues", false);
    await settle();
    expect(look(p, "store:trust")).toMatchObject({ text: "2", tag: "played" });
    expect(p.badge("store:trust")!.dataset["status"]).toBe("error");
    expect(p.badge("store:trust")!.getAttribute("aria-label")).toBe(
      "Your change was not saved, so this is back to 2.",
    );
  });

  test("Forget played values shows only while the scene has some, and leaves the values set", async () => {
    const p = await onValuesTab({ interrogation: { "store:suspect": '"Bo"' } }, played());
    expect(
      [...p.routeList.querySelectorAll("footer button")].map((b) => b.textContent),
    ).toEqual(["Load a save", "Forget played values", "Reset all"]);
    button(p, "Forget played values")!.click();
    expect(p.changes().at(-1).params).toEqual({
      start: "interrogation",
      changes: {},
      forgetAll: true,
    });
    p.hostAnswers("preview/changeStartingValues");
    await settle();
    expect(button(p, "Forget played values")).toBeUndefined();
    expect(look(p, "store:trust")).toEqual(UNSET);
    expect(look(p, "store:suspect")).toMatchObject({ text: '"Bo"', set: true });
    expect(status(p)).toBe("1 of 8 values set");

    const other = await onValuesTab({}, { attic: played()["interrogation"]! });
    expect(button(other, "Forget played values")).toBeUndefined();
    expect(status(other)).toBe("0 of 8 values set");
  });

  test("Reset all clears the values set and forgets the played ones, with only played ones too", async () => {
    const p = await onValuesTab({ interrogation: { "store:suspect": '"Bo"' } }, played());
    button(p, "Reset all")!.click();
    expect(p.changes().at(-1).params).toEqual({
      start: "interrogation",
      changes: { "store:suspect": null },
      forgetAll: true,
    });
    expect(p.rows().every((r) => !r.hasAttribute("data-played") && !r.hasAttribute("data-set"))).toBe(true);
    p.hostAnswers("preview/changeStartingValues");
    await settle();
    expect(status(p)).toBe("0 of 8 values set");
    expect(button(p, "Reset all")!.disabled).toBe(true);

    const only = await onValuesTab({}, played());
    expect(button(only, "Reset all")!.disabled).toBe(false);
    button(only, "Reset all")!.click();
    expect(only.changes().at(-1).params).toEqual({
      start: "interrogation",
      changes: {},
      forgetAll: true,
    });
  });

  test("a played field left as it is stays played, an edited one is set, and an emptied one goes back to it", async () => {
    const p = await onValuesTab({}, played());
    const enter = (key: string) =>
      p.input(key).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    enter("store:trust");
    p.input("store:trust").dispatchEvent(new FocusEvent("blur"));
    expect(p.changes()).toHaveLength(0);
    p.type("store:trust", "");
    expect(p.changes()).toHaveLength(0);
    expect(look(p, "store:trust")).toMatchObject({ text: "2", tag: "played" });
    p.type("store:trust", "-1");
    expect(p.changes().at(-1).params).toEqual({
      start: "interrogation",
      changes: { "store:trust": "-1" },
    });
    expect(look(p, "store:trust")).toMatchObject({ text: "-1", set: true, tag: null });
  });

  test("every row keeps the parts it had, with the tag added to the played ones", async () => {
    const p = await onValuesTab({ interrogation: { "store:suspect": '"Bo"' } }, played());
    for (const row of p.rows()) {
      const parts = [
        ...row.querySelectorAll(".sv-name, .sv-field, .sv-input, .sv-played, .sv-slot, .sv-clear"),
      ].map((c) => c.classList[0]);
      expect(parts.filter((part) => part !== "sv-played")).toEqual([
        "sv-name",
        "sv-field",
        "sv-input",
        "sv-slot",
        "sv-clear",
      ]);
      expect(parts.includes("sv-played")).toBe(row.hasAttribute("data-played"));
    }
  });

  const described = (element: Element, depth = 0): string[] => [
    [
      " ".repeat(depth) + element.tagName,
      ...[...element.attributes]
        .filter(
          ({ name, value }) =>
            !["id", "for", "aria-controls"].includes(name) && !(name === "title" && value === ""),
        )
        .map(({ name, value }) => `${name}="${value}"`)
        .sort(),
      element instanceof HTMLInputElement ? element.value : "",
      element.children.length === 0 ? element.textContent : "",
    ].join(" "),
    ...[...element.children].flatMap((child) => described(child, depth + 1)),
  ];
  const tabDrawn = (p: Tab) =>
    described(p.routeList.querySelector(".sv-tab")!).join("\n");

  test("is what it is without a run where the host keeps no played values or the option is off", async () => {
    const values = { interrogation: { "store:trust": "-1" } };
    const without = await onValuesTab(values);
    const today = tabDrawn(without);
    expect(today).not.toMatch(/played/i);
    const p = await onValuesTab(values, played());
    expect(tabDrawn(p)).not.toBe(today);
    await follow(p, false);
    expect(tabDrawn(p)).toBe(today);
    expect(shownText(p.valuesTab()!)).toBe("Starting values1");
    const told = () => p.asked.filter(([method]) => method === "game/setStartingValues").at(-1)![1];
    expect(told()).toEqual({ values, played: played(), followPlayed: false });
    await runEnds(p, { lost: true });
    expect(tabDrawn(p)).toBe(today);
    const before = p.previewed.length;
    await follow(p, true);
    expect(told().followPlayed).toBe(true);
    expect(p.previewed.length).toBe(before + 1);
    expect(tag(p, "param:hour")!.textContent).toBe("played");
  });

  test("a run's record shows at once, goes to the host, and is drawn once", async () => {
    const p = await onValuesTab({}, {});
    expect(button(p, "Forget played values")).toBeUndefined();
    const run = played();
    const ended = runEnds(p, { run });
    expect(status(p)).toBe("0 set, 5 played, of 8 values");
    expect(p.sent.at(-1)).toMatchObject({
      method: "preview/recordPlayedValues",
      params: { played: run },
    });
    const drawn = p.previewed.length;
    p.hostAnswers("preview/recordPlayedValues");
    await ended;
    expect(status(p)).toBe("0 set, 5 played, of 8 values");
    expect(p.previewed.length).toBe(drawn);
  });

  test.each([
    ["the host did not keep", { run: { interrogation: { values: { "store:trust": "7" } } } }],
    ["could not be read against the script as it is", { lost: true }],
  ])("a record %s says so under the rows until the next change, on the values the host last sent", async (_, record) => {
    const p = await onValuesTab({}, played());
    const ended = runEnds(p, record);
    if ("run" in record) {
      expect(look(p, "store:trust")).toMatchObject({ text: "7", tag: "played" });
      p.hostAnswers("preview/recordPlayedValues", false);
    }
    await ended;
    expect(look(p, "store:trust")).toMatchObject({ text: "2", tag: "played" });
    expect(status(p)).toBe("Played values could not be saved.");
    p.type("store:trust", "3");
    expect(status(p)).toBe("1 set, 4 played, of 8 values");
  });
});
