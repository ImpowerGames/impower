import "./resizeObserverStub";
import { afterEach, describe, expect, test } from "vitest";
import {
  MessageProtocol,
  sendProtocolMessage,
} from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ChangeRoutePinsMessage } from "@impower/spark-editor-protocol/src/protocols/preview/ChangeRoutePinsMessage";
import { SetRoutePinsMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import type { PreviewRoute } from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import { GamePlayerController } from "../src/GamePlayerController";
import {
  LAST_RUN_CHANGED,
  lastRunChange,
  PLAYED_NOT_SAVED,
  RUN_NOT_KEPT,
} from "../src/route/routeView";

const URI = "file://proj/main.sd";

const at = (line: number, uri = URI) => ({
  uri,
  range: {
    start: { line: line - 1, character: 0 },
    end: { line: line - 1, character: 0 },
  },
});

const pin = (line: number, offer = 1) => ({ uri: URI, line: line - 1, offer });

const options = (pinned?: number) =>
  [
    ["Tell the truth.", 8],
    ["Show the photograph.", 10],
    ["Lie.", 12],
  ].map(([text, line]) => ({
    location: at(line as number),
    text: text as string,
    offer: 1,
    ...(pinned === line ? { pinned: true as const } : {}),
  }));

const pinnedRoute = (): PreviewRoute => ({
  start: { scene: "interrogation", location: at(4) },
  target: at(21),
  decisions: [
    {
      kind: "pinned",
      location: at(8),
      text: "Tell the truth.",
      meeting: 1,
      options: options(8),
    },
    { kind: "forced", location: at(15), text: "trust > 3", verdict: true },
    { kind: "clipped", location: at(18), text: "", verdict: false, passes: 12480 },
  ],
});

const notFollowedRoute = (): PreviewRoute => ({
  start: { scene: "interrogation", location: at(4) },
  target: at(11),
  decisions: [
    {
      kind: "auto",
      location: at(10),
      text: "Show the photograph.",
      meeting: 1,
      options: options(12),
      notFollowed: true,
    },
  ],
});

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
  (controller as any)._options = { workspace: "file://proj" };
  controllers.push(controller);
  const report = (route: PreviewRoute) =>
    (controller as any).updateExecutionLabels({
      conditions: [],
      choices: [],
      state: "previewing",
      simulation: "success",
      route,
    });
  const hostPins = (
    pins: ReturnType<typeof pin>[],
    played?: ReturnType<typeof pin>[],
    followPlayed?: boolean,
  ) =>
    (controller as any).handleSetRoutePins(
      SetRoutePinsMessage.type.request({ pins, played, followPlayed }),
    );
  const open = () =>
    routeButton.querySelector<HTMLButtonElement>(".route-button")!.click();
  const expand = async () => {
    routeList
      .querySelector<HTMLButtonElement>("button[aria-expanded]")!
      .click();
    await settle();
  };
  const button = (label: string, within: ParentNode = routeList) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === label,
    );
  const option = (text: string) =>
    [...routeList.querySelectorAll<HTMLElement>(".route-pin-option")].find(
      (o) => o.querySelector(".route-pin-option-text")?.textContent === text,
    )!;
  const requests = () =>
    sent.filter((m) => ChangeRoutePinsMessage.type.isRequest(m));
  const answer = (
    result:
      | {
          pins: ReturnType<typeof pin>[];
          played?: ReturnType<typeof pin>[];
        }
      | "error",
  ) => {
    const request = requests().at(-1)!;
    sendProtocolMessage(
      result === "error"
        ? ChangeRoutePinsMessage.type.error(request.id, {
            code: 1,
            message: "not saved",
          })
        : ChangeRoutePinsMessage.type.response(request.id, result),
    );
  };
  return {
    controller,
    routeButton,
    routeList,
    report,
    hostPins,
    open,
    expand,
    button,
    option,
    requests,
    answer,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  for (const controller of controllers.splice(0)) {
    (controller as any)._routeState.open = false;
    controller.dispose();
  }
  document.body.replaceChildren();
});

describe("the pin control", () => {
  test("a choice entry expands to the options offered at its stop, the one taken marked, with Pin or Pinned", async () => {
    const p = player();
    await p.hostPins([pin(8)]);
    p.report(pinnedRoute());
    p.open();
    const entry = p.routeList.querySelector<HTMLElement>(
      '[data-route-entry][data-kind="pinned"]',
    )!;
    expect(entry.querySelector("[data-route-badge]")!.textContent).toBe("Pinned");
    expect(p.routeList.querySelector(".route-pin-control")).toBeNull();
    entry.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click();
    await settle();
    expect(
      p.routeList.querySelector(".route-pin-sentence")!.textContent,
    ).toBe("The preview takes your pinned option here.");
    expect(
      [...p.routeList.querySelectorAll(".route-pin-option")].map((o) => [
        o.querySelector(".route-pin-option-text")!.textContent,
        o.querySelector(".route-pin-taken")?.textContent ?? "",
        o.querySelector(".route-pin-button")!.textContent,
        o.querySelector(".route-pin-button")!.getAttribute("aria-pressed"),
      ]),
    ).toEqual([
      ["Tell the truth.", "Taken", "Pinned", "true"],
      ["Show the photograph.", "", "Pin", "false"],
      ["Lie.", "", "Pin", "false"],
    ]);
    expect(p.button("Unpin")).toBeDefined();
  });

  test("pinning an option asks the host to pin it and to unpin the other pin at that stop", async () => {
    const p = player();
    await p.hostPins([pin(8)]);
    p.report(pinnedRoute());
    p.open();
    await p.expand();
    p.button("Pin", p.option("Lie."))!.click();
    const [request] = p.requests();
    expect(request!.params).toEqual({ add: [pin(12)], remove: [pin(8)] });
    expect(p.button("Pinned", p.option("Lie."))).toBeDefined();
    expect(p.button("Pin", p.option("Tell the truth."))).toBeDefined();
    p.answer({ pins: [pin(12)] });
    await settle();
    expect(p.button("Pinned", p.option("Lie."))).toBeDefined();
    expect(p.routeList.querySelector(".route-pin-note")).toBeNull();
  });

  test("the pin control stays open when the route the pin makes takes another option there", async () => {
    const p = player();
    await p.hostPins([pin(8)]);
    p.report(pinnedRoute());
    p.open();
    await p.expand();
    p.button("Pin", p.option("Lie."))!.click();
    p.answer({ pins: [pin(12)] });
    await settle();
    const [choice, ...rest] = pinnedRoute().decisions;
    p.report({
      ...pinnedRoute(),
      decisions: [
        {
          ...choice!,
          location: at(12),
          text: "Lie.",
          options: options(12),
        },
        ...rest,
      ],
    });
    await settle();
    expect(p.routeList.querySelector(".route-pin-control")).not.toBeNull();
    expect(
      p.option("Lie.").querySelector(".route-pin-taken")!.textContent,
    ).toBe("Taken");
    expect(p.button("Pinned", p.option("Lie."))).toBeDefined();
  });

  test("the pin control stays open when the pin closes a gate on the first option there", async () => {
    const gated = (): PreviewRoute => ({
      start: { scene: "s", location: at(3) },
      target: at(10),
      decisions: [
        { kind: "forced", location: at(5), text: "key", verdict: true },
        {
          kind: "pinned",
          location: at(5),
          text: "Show the key.",
          meeting: 1,
          menu: at(4),
          options: [
            { location: at(5), text: "Show the key.", offer: 1, pinned: true },
            { location: at(7), text: "Wait.", offer: 1 },
          ],
        },
      ],
    });
    const p = player();
    await p.hostPins([pin(5)]);
    p.report(gated());
    p.open();
    p.routeList
      .querySelector<HTMLButtonElement>('[data-route-entry][data-kind="pinned"] button[aria-expanded]')!
      .click();
    await settle();
    p.button("Pin", p.option("Wait."))!.click();
    expect(p.requests().at(-1)!.params).toEqual({
      add: [pin(7)],
      remove: [pin(5)],
    });
    p.answer({ pins: [pin(7)] });
    await settle();
    p.report({
      ...gated(),
      decisions: [
        {
          kind: "pinned",
          location: at(7),
          text: "Wait.",
          meeting: 1,
          menu: at(4),
          options: [{ location: at(7), text: "Wait.", offer: 1, pinned: true }],
        },
      ],
    });
    await settle();
    expect(p.routeList.querySelector(".route-pin-control")).not.toBeNull();
    expect(p.button("Pinned", p.option("Wait."))).toBeDefined();
  });

  test("a pin on an option the menu did not offer is replaced by pinning another option there, and Unpin removes it", async () => {
    const p = player();
    await p.hostPins([pin(5)]);
    p.report({
      start: { scene: "s", location: at(3) },
      target: at(8),
      decisions: [
        {
          kind: "auto",
          location: at(7),
          text: "Wait.",
          meeting: 1,
          menu: at(4),
          options: [{ location: at(7), text: "Wait.", offer: 1 }],
          notFollowed: true,
          unofferedPins: [pin(5)],
        },
      ],
    });
    p.open();
    p.button("Unpin")!.click();
    expect(p.requests().at(-1)!.params).toEqual({ remove: [pin(5)] });
    p.answer({ pins: [pin(5)] });
    await settle();
    p.button("Pin", p.option("Wait."))!.click();
    expect(p.requests().at(-1)!.params).toEqual({
      add: [pin(7)],
      remove: [pin(5)],
    });
  });

  test("Unpin and pressing Pinned remove the stop's pin", async () => {
    const p = player();
    await p.hostPins([pin(8)]);
    p.report(pinnedRoute());
    p.open();
    await p.expand();
    p.button("Unpin")!.click();
    expect(p.requests().at(-1)!.params).toEqual({ remove: [pin(8)] });
    p.answer({ pins: [pin(8)] });
    await settle();
    p.button("Pinned", p.option("Tell the truth."))!.click();
    expect(p.requests().at(-1)!.params).toEqual({ remove: [pin(8)] });
  });

  test("a host that does not save the change returns the control to its previous state with a note", async () => {
    const p = player();
    await p.hostPins([pin(8)]);
    p.report(pinnedRoute());
    p.open();
    await p.expand();
    p.button("Pin", p.option("Lie."))!.click();
    expect(p.button("Pinned", p.option("Lie."))).toBeDefined();
    p.answer("error");
    await settle();
    expect(p.button("Pin", p.option("Lie."))).toBeDefined();
    expect(p.button("Pinned", p.option("Tell the truth."))).toBeDefined();
    expect(p.routeList.querySelector(".route-pin-note")!.textContent).toBe(
      "The pin was not saved.",
    );
  });

  test("two changes the host does not save, answered in turn, leave the pins the host keeps", async () => {
    const p = player();
    await p.hostPins([]);
    p.report(pinnedRoute());
    p.open();
    await p.expand();
    p.button("Pin", p.option("Lie."))!.click();
    p.button("Pin", p.option("Show the photograph."))!.click();
    const [first, second] = p.requests();
    const reject = (request: any) =>
      sendProtocolMessage(
        ChangeRoutePinsMessage.type.error(request.id, {
          code: 1,
          message: "not saved",
        }),
      );
    reject(first);
    await settle();
    expect(p.button("Pinned", p.option("Show the photograph."))).toBeDefined();
    expect(p.button("Pin", p.option("Lie."))).toBeDefined();
    reject(second);
    await settle();
    expect(
      [...p.routeList.querySelectorAll(".route-pin-button")].map(
        (b) => b.textContent,
      ),
    ).toEqual(["Pin", "Pin", "Pin"]);
    expect(p.routeList.querySelector(".route-pin-note")!.textContent).toBe(
      "The pin was not saved.",
    );
  });

  test("a pin that was not followed is said so in its expanded entry", async () => {
    const p = player();
    await p.hostPins([pin(12)]);
    p.report(notFollowedRoute());
    p.open();
    expect(
      p.routeList.querySelector(".route-pin-sentence")!.textContent,
    ).toBe(
      "Previewing line 11, which can't be reached through your pin, so the preview took another option here. The pin still holds for other lines.",
    );
    expect(p.button("Pinned", p.option("Lie."))).toBeDefined();
    expect(
      p.option("Show the photograph.").querySelector(".route-pin-taken")!
        .textContent,
    ).toBe("Taken");
  });

  test("Clear pins shows while any pin exists and removes every pin", async () => {
    const p = player();
    p.report(pinnedRoute());
    p.open();
    expect(p.button("Clear pins")).toBeUndefined();
    await p.hostPins([pin(8), { uri: "file://proj/other.sd", line: 3, offer: 2 }]);
    p.button("Clear pins")!.click();
    expect(p.requests().at(-1)!.params).toEqual({ removeAll: true });
  });

  test("a pin whose line holds no option is listed with Remove", async () => {
    const p = player();
    await p.hostPins([pin(8), pin(9)]);
    p.report({ ...pinnedRoute(), unresolvedPins: [pin(9)] });
    p.open();
    const unresolved = p.routeList.querySelector<HTMLElement>(
      ".route-unresolved-pin",
    )!;
    expect(unresolved.querySelector(".route-text")!.textContent).toBe(
      "Pin at line 9 of main: no option on this line",
    );
    p.button("Remove", unresolved)!.click();
    expect(p.requests().at(-1)!.params).toEqual({ remove: [pin(9)] });
  });
});

describe("pinning the last run", () => {
  const run = [
    { pin: pin(8), others: [pin(10), pin(12)] },
    { pin: pin(12, 2), others: [pin(8, 2), pin(10, 2)] },
  ];

  test("pins each menu of the run as played and removes the other pins at those menus", () => {
    expect(lastRunChange([pin(10), pin(10, 2), pin(10, 3)], run)).toEqual({
      add: [pin(8), pin(12, 2)],
      remove: [pin(10), pin(10, 2)],
    });
  });

  test("changes nothing when the pins already follow the run", () => {
    expect(lastRunChange([pin(8), pin(12, 2)], run)).toBeNull();
  });

  test("is offered after a run with its count, in the singular for one choice", () => {
    const p = player();
    (p.controller as any)._routeState.lastRun = 2;
    p.report(pinnedRoute());
    p.open();
    expect(p.button("Pin the 2 choices from the last run")).toBeDefined();
    (p.controller as any)._routeState.lastRun = 1;
    (p.controller as any).renderRoute();
    expect(p.button("Pin the 1 choice from the last run")).toBeDefined();
  });

  test("says the choices were not pinned when the run cannot be placed in the script", async () => {
    const p = player();
    (p.controller as any)._routeState.lastRun = 2;
    p.report(pinnedRoute());
    p.open();
    p.button("Pin the 2 choices from the last run")!.click();
    await settle();
    expect(p.requests()).toEqual([]);
    expect(p.routeList.querySelector(".route-pin-note")!.textContent).toBe(
      LAST_RUN_CHANGED,
    );
    expect(p.routeList.querySelector(".route-pin-last-run")).toBeNull();
  });
});

describe("a run's played choices", () => {
  const playedRoute = (): PreviewRoute => ({
    ...pinnedRoute(),
    decisions: [
      {
        kind: "played",
        location: at(12),
        text: "Lie.",
        meeting: 1,
        options: options().map((option) =>
          option.text === "Lie." ? { ...option, played: true as const } : option,
        ),
      },
    ],
  });
  const record = { change: { add: [pin(12)], remove: [pin(8)] } };
  const ended = (p: ReturnType<typeof player>, played?: unknown) =>
    (p.controller as any)._routeChoices.runEnded({ choices: 1, played });
  const heldPlayed = (p: ReturnType<typeof player>) =>
    (p.controller as any)._routeState.played;
  const note = (p: ReturnType<typeof player>) =>
    p.routeList.querySelector(".route-pin-note")?.textContent ?? null;

  test("are sent to the host and shown at once, and kept as the host answers", async () => {
    const p = player();
    await p.hostPins([], [pin(8), pin(30)]);
    p.report(playedRoute());
    p.open();
    void ended(p, record);
    expect(p.requests().map((r) => r.params)).toEqual([{ played: record.change }]);
    expect(heldPlayed(p)).toEqual([pin(30), pin(12)]);
    p.answer({ pins: [], played: [pin(12), pin(30)] });
    await settle();
    expect(heldPlayed(p)).toEqual([pin(12), pin(30)]);
    expect(note(p)).toBeNull();
  });

  test("survive a list the host sent before it heard of the run", async () => {
    const p = player();
    await p.hostPins([], []);
    void ended(p, record);
    await p.hostPins([pin(20)], []);
    expect(heldPlayed(p)).toEqual([pin(12)]);
    expect((p.controller as any)._routeChoices.told).toMatchObject({
      pins: [pin(20)],
      played: [pin(12)],
    });
  });

  test("the host does not save stay for the session, with a note", async () => {
    const p = player();
    await p.hostPins([], [pin(8)]);
    p.report(playedRoute());
    p.open();
    void ended(p, record);
    p.answer("error");
    await settle();
    expect(note(p)).toBe("Played choices could not be saved.");
    expect(heldPlayed(p)).toEqual([pin(12)]);
    expect(p.button("Forget played choices")).toBeDefined();
  });

  test("lost to an edit are said to be, until the next run", async () => {
    const p = player();
    await p.hostPins([], []);
    p.report(playedRoute());
    p.open();
    await ended(p, { lost: true });
    expect(note(p)).toBe(
      "The script has changed where the last run chose, so its choices were not kept.",
    );
    expect(RUN_NOT_KEPT).toBe(note(p));
    expect(p.requests()).toEqual([]);
    await ended(p);
    expect(note(p)).toBeNull();
  });

  test("give no note while the preview does not follow them", async () => {
    const p = player();
    await p.hostPins([], [], false);
    p.report(playedRoute());
    p.open();
    await ended(p, { lost: true });
    expect(note(p)).toBeNull();
    void ended(p, record);
    p.answer("error");
    await settle();
    expect(note(p)).toBeNull();
    expect(heldPlayed(p)).toBeUndefined();
  });

  test("are forgotten one or all, leaving pins, and come back when the host does not save that", async () => {
    const p = player();
    await p.hostPins([pin(30)], [pin(12), pin(40)]);
    p.report(playedRoute());
    p.open();
    await p.expand();
    p.button("Forget")!.click();
    expect(p.requests().at(-1)!.params).toEqual({ played: { remove: [pin(12)] } });
    expect(heldPlayed(p)).toEqual([pin(40)]);
    p.answer("error");
    await settle();
    expect(heldPlayed(p)).toEqual([pin(12), pin(40)]);
    expect(note(p)).toBe(PLAYED_NOT_SAVED);
    p.button("Forget played choices")!.click();
    expect(p.requests().at(-1)!.params).toEqual({ played: { removeAll: true } });
    p.answer({ pins: [pin(30)], played: [] });
    await settle();
    expect(heldPlayed(p)).toEqual([]);
    expect(p.button("Clear pins")).toBeDefined();
    expect(p.button("Forget played choices")).toBeUndefined();
    expect(note(p)).toBeNull();
  });

  test("stay when every pin is cleared", async () => {
    const p = player();
    await p.hostPins([pin(8)], [pin(12)]);
    p.report(playedRoute());
    p.open();
    p.button("Clear pins")!.click();
    p.answer({ pins: [], played: [pin(12)] });
    await settle();
    expect(heldPlayed(p)).toEqual([pin(12)]);
    expect(p.button("Clear pins")).toBeUndefined();
  });
});

describe("the route button's pin", () => {
  test("shows when pins steered the route and nothing was forced or clipped", () => {
    const p = player();
    p.report({
      ...pinnedRoute(),
      decisions: [pinnedRoute().decisions[0]!],
    });
    expect(
      [...p.routeButton.querySelectorAll(".route-icon")].map((i) =>
        i.getAttribute("data-icon"),
      ),
    ).toEqual(["pinned"]);
    p.report(pinnedRoute());
    expect(
      [...p.routeButton.querySelectorAll(".route-icon")].map((i) =>
        i.getAttribute("data-icon"),
      ),
    ).toEqual(["forced"]);
  });
});
