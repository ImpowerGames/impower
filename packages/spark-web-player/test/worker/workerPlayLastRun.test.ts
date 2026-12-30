import { ChangeRoutePinsMessage } from "@impower/spark-editor-protocol/src/protocols/preview/ChangeRoutePinsMessage";
import { RecordPlayedValuesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/RecordPlayedValuesMessage";
import { SetRoutePinsMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import { SetStartingValuesMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SetStartingValuesMessage";
import { INTERROGATION, lineWith } from "@impower/spark-engine/test/harness/playedRuns";
import { recordPlayedValues, type PlayedValues } from "@impower/sparkdown/src/program/playedValues";
import type { StartingValues } from "@impower/sparkdown/src/program/startingValueLiterals";
import { describe, expect, it, vi } from "vitest";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/messages";
import { HeldPlayedValues } from "../../src/main/workers/HeldPlayedValues";
import { PlayMessage } from "../../src/main/workers/messages/PlayMessage";
import { StopPlayMessage } from "../../src/main/workers/messages/StopPlayMessage";
import { putAtStartPoint } from "../../src/main/workers/putAtStartPoint";
import { programIdentity } from "../../src/utils/programIdentity";
import {
  changedPins,
  LAST_RUN_CHANGED,
  RUN_NOT_KEPT,
} from "../../src/route/routeView";
import { createPlayerHarness, MAIN_URI, settle, writtenText } from "./playerHarness";
import { choiceTexts, choicesOf, globalIfDeclared } from "@impower/sparkdown/test/vmReads";

const SOURCE = `store trust = 0

scene start
  choose
    * [Knock.]
      HERO:
        Knocked.
    * [Walk in.]
      HERO:
        Walked in.
  end
  INSPECTOR:
    Where were you at nine?
  choose
    * [Tell the truth.]
      trust += 2
    * [Show the photograph.]
      trust += 5
    * [Lie.]
      trust -= 1
  end
  HERO:
    Trust is {trust}.
  choose
    * [Leave.]
      HERO:
        Left.
    * [Stay.]
      HERO:
        Stayed.
  end
  HERO:
    The end.
end
`;

const GATED = `store key = false
store chosen = 0

scene start
  HERO:
    Start here.
  choose
    if key then
      + [Show key.]
        chosen = 1
    end
    + [Wait.]
      chosen = 2
  end
  HERO:
    Result {chosen}.
end
`;

const UNREACHED = `scene start
  choose
    * [Alpha.]
      HERO:
        Alpha said.
    * [Beta.]
      HERO:
        Beta said.
  end
  HERO:
    Shared line.
end

scene other
  HERO:
    Before.
  done
  HERO:
    Jump start.
  choose
    * [New.]
      HERO:
        New said.
  end
end
`;

const lineIn = (source: string, text: string) =>
  source.split("\n").findIndex((l) => l.includes(text));
const pinIn = (source: string, text: string, offer = 1) => ({
  uri: MAIN_URI,
  line: lineIn(source, text),
  offer,
});

const shown = (h: any) => {
  const game = h.workerState.gameState.game;
  return {
    decisions: (game.previewRoute?.decisions ?? []).map((d: any) => [
      d.kind,
      d.text,
    ]),
    trust: globalIfDeclared(game.vm, "trust"),
  };
};

const choose = async (h: any, text: string) => {
  const game = h.playing();
  for (let i = 0; i < 50 && choicesOf(game.vm).length === 0; i++) {
    game.clickedToContinue();
    await h.tick(1000 / 60, 2);
  }
  const index = choiceTexts(game.vm).indexOf(text);
  expect(index, text).toBeGreaterThanOrEqual(0);
  game.chosePathToContinue(index);
  await h.tick(1000 / 60, 2);
};

const changeRequests = (h: any) =>
  h.toEditor.filter((m: any) => ChangeRoutePinsMessage.type.isRequest(m));

const footButton = (h: any) =>
  [
    ...h.controller.refs.routeList.querySelectorAll(".route-pin-last-run"),
  ][0] as HTMLButtonElement | undefined;

const playerOf = async (source: string, line: number) => {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: source }],
    startFrom: { file: MAIN_URI, line },
    manualClock: true,
  });
  const win = h.overlay.ownerDocument.defaultView as any;
  win.requestAnimationFrame ??= (callback: () => void) =>
    setTimeout(callback, 0);
  const refs = h.controller.refs;
  refs.routeButton = win.document.createElement("div");
  refs.routeList = win.document.createElement("div");
  return h;
};

const playTo = async (h: any, from: number, choices: string[]) => {
  await h.select(from);
  await settle(40);
  expect(await h.controller.startGameAndApp()).toBe(true);
  await settle(40);
  for (const text of choices) {
    await choose(h, text);
  }
};

const playAndStop = async (h: any, from: number, choices: string[]) => {
  await playTo(h, from, choices);
  await h.controller.stopGame("quit");
  await settle(40);
};

const pressFoot = async (h: any) => {
  h.controller.setRouteOpen(true);
  await settle(5);
  const button = footButton(h);
  const text = button?.textContent ?? null;
  button?.click();
  await settle(40);
  return { text, requests: changeRequests(h) };
};

const setPins = async (h: any, pins: ReturnType<typeof pinIn>[]) => {
  await h.controller.handleSetRoutePins(SetRoutePinsMessage.type.request({ pins }));
  await settle(40);
};

const insertAtTop = async (h: any, text: string) => {
  await h.edit([
    {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      text,
    },
  ]);
  await h.compile();
};

describe("PLAY and the pins", () => {
  it("changes no pin and no route, and offers to pin its run as played", async () => {
    const h = await playerOf(SOURCE, lineIn(SOURCE, "Trust is"));
    try {
      await h.compile();
      await h.select(lineIn(SOURCE, "Trust is"));
      await settle(40);
      const before = shown(h);
      expect(before).toEqual({
        decisions: [
          ["auto", "Knock."],
          ["auto", "Tell the truth."],
        ],
        trust: 2,
      });

      await playAndStop(h, lineIn(SOURCE, "Where were you at nine?"), [
        "Lie.",
        "Stay.",
      ]);

      expect(changeRequests(h)).toEqual([]);
      await h.select(lineIn(SOURCE, "Trust is"));
      await settle(40);
      expect(shown(h)).toEqual(before);

      const { text, requests } = await pressFoot(h);
      expect(text).toBe("Pin the 3 choices from the last run");
      expect(requests.map((r: any) => r.params)).toEqual([
        {
          add: [
            pinIn(SOURCE, "[Knock.]"),
            pinIn(SOURCE, "[Lie.]"),
            pinIn(SOURCE, "[Stay.]"),
          ],
          remove: [],
        },
      ]);
    } finally {
      h.dispose();
    }
  }, 120_000);

  it("pinning the run removes a pin on an option a played menu did not offer", async () => {
    const h = await playerOf(GATED, lineIn(GATED, "Result"));
    try {
      await h.compile();
      await h.select(lineIn(GATED, "Result"));
      await settle(40);
      await setPins(h, [pinIn(GATED, "[Show key.]")]);
      await playAndStop(h, lineIn(GATED, "Start here."), ["Wait."]);
      await h.select(lineIn(GATED, "Result"));
      await settle(40);

      const { text, requests } = await pressFoot(h);
      expect(text).toBe("Pin the 1 choice from the last run");
      expect(requests.map((r: any) => r.params)).toEqual([
        { add: [pinIn(GATED, "[Wait.]")], remove: [pinIn(GATED, "[Show key.]")] },
      ]);
    } finally {
      h.dispose();
    }
  }, 120_000);

  it("pinning the run removes a pin added to that menu after the run", async () => {
    const h = await playerOf(GATED, lineIn(GATED, "Result"));
    try {
      await h.compile();
      await h.select(lineIn(GATED, "Result"));
      await settle(40);
      await playAndStop(h, lineIn(GATED, "Start here."), ["Wait."]);
      await setPins(h, [pinIn(GATED, "[Show key.]")]);
      await h.select(lineIn(GATED, "Result"));
      await settle(40);

      const { requests } = await pressFoot(h);
      expect(requests.map((r: any) => r.params)).toEqual([
        { add: [pinIn(GATED, "[Wait.]")], remove: [pinIn(GATED, "[Show key.]")] },
      ]);
    } finally {
      h.dispose();
    }
  }, 120_000);

  it("pinning the run follows its options to the lines an edit above moved them to", async () => {
    const h = await playerOf(GATED, lineIn(GATED, "Result"));
    try {
      await h.compile();
      await h.select(lineIn(GATED, "Result"));
      await settle(40);
      await playAndStop(h, lineIn(GATED, "Start here."), ["Wait."]);
      await insertAtTop(h, "\n\n");
      await h.select(lineIn(GATED, "Result") + 2);
      await settle(40);

      const { requests } = await pressFoot(h);
      const wait = pinIn(GATED, "[Wait.]");
      expect(requests.map((r: any) => r.params)).toEqual([
        { add: [{ ...wait, line: wait.line + 2 }], remove: [] },
      ]);
    } finally {
      h.dispose();
    }
  }, 120_000);

  it("pins only the run's own choices when PLAY starts at a line no route reaches", async () => {
    const h = await playerOf(UNREACHED, lineIn(UNREACHED, "Shared line."));
    try {
      await h.compile();
      await h.select(lineIn(UNREACHED, "Shared line."));
      await settle(40);
      expect(shown(h).decisions).toEqual([["auto", "Alpha."]]);
      await playAndStop(h, lineIn(UNREACHED, "Jump start."), ["New."]);
      await h.select(lineIn(UNREACHED, "Shared line."));
      await settle(40);

      const { text, requests } = await pressFoot(h);
      expect(text).toBe("Pin the 1 choice from the last run");
      expect(requests.map((r: any) => r.params)).toEqual([
        { add: [pinIn(UNREACHED, "[New.]")], remove: [] },
      ]);
    } finally {
      h.dispose();
    }
  }, 120_000);

  it("pins nothing and says so once a menu the run chose at was edited", async () => {
    const h = await playerOf(GATED, lineIn(GATED, "Result"));
    try {
      await h.compile();
      await h.select(lineIn(GATED, "Result"));
      await settle(40);
      await playAndStop(h, lineIn(GATED, "Start here."), ["Wait."]);
      const line = lineIn(GATED, "[Wait.]");
      const at = GATED.split("\n")[line]!.indexOf("Wait.");
      await h.edit([
        {
          range: {
            start: { line, character: at },
            end: { line, character: at + "Wait.".length },
          },
          text: "Wait here.",
        },
      ]);
      await h.compile();
      await h.select(lineIn(GATED, "Result"));
      await settle(40);

      const { text, requests } = await pressFoot(h);
      expect(text).toBe("Pin the 1 choice from the last run");
      expect(requests).toEqual([]);
      const list = h.controller.refs.routeList as HTMLElement;
      expect(list.querySelector(".route-pin-note")?.textContent).toBe(
        LAST_RUN_CHANGED,
      );
      expect(footButton(h)).toBeUndefined();
    } finally {
      h.dispose();
    }
  }, 120_000);
});

type Pins = ReturnType<typeof pinIn>[];

interface HostLists {
  pins: Pins;
  played?: Pins;
  followPlayed?: boolean;
}

const HOSTS: [string, HostLists][] = [
  ["the host follows played choices", { pins: [], played: [] }],
  ["the host does not follow them", { pins: [], played: [], followPlayed: false }],
  ["the host keeps none", { pins: [] }],
];

const hostOf = async (h: any, lists: HostLists) => {
  const requests: any[] = [];
  const host = { lists, requests, answering: Promise.resolve() };
  h.controller.requestHost = async (type: any, params: any) => {
    if (type.method !== ChangeRoutePinsMessage.method) {
      return type.method === "preview/listSaves" ? { saves: [] } : {};
    }
    requests.push(params);
    lists.pins = changedPins(lists.pins, params);
    if (lists.played) {
      lists.played = changedPins(lists.played, params.played ?? {});
    }
    await host.answering;
    return { pins: lists.pins, ...(lists.played ? { played: lists.played } : {}) };
  };
  await h.controller.handleSetRoutePins(
    SetRoutePinsMessage.type.request({ ...lists }),
  );
  await settle(40);
  return host;
};

const stopRecords = (h: any) =>
  h.toPage
    .filter(
      (m: any) =>
        m.method === StopPlayMessage.method && m.result?.choices !== undefined,
    )
    .map((m: any) => m.result.played);

const previewsOf = (h: any) => {
  const previews: string[][][] = [];
  const update = h.controller.updateExecutionLabels.bind(h.controller);
  h.controller.updateExecutionLabels = (params?: any) => {
    if (params?.route) {
      previews.push(params.route.decisions.map((d: any) => [d.kind, d.text]));
    }
    return update(params);
  };
  return previews;
};

const noteOf = (h: any) => h.controller._routeState.pinNote;

const byLine = (pins: Pins) => [...pins].sort((a, b) => a.line - b.line);

const TRUST = lineIn(SOURCE, "Trust is");
const ASKED = lineIn(SOURCE, "Where were you at nine?");
const KNOCK = pinIn(SOURCE, "[Knock.]");
const WALK = pinIn(SOURCE, "[Walk in.]");
const TELL = pinIn(SOURCE, "[Tell the truth.]");
const PHOTO = pinIn(SOURCE, "[Show the photograph.]");
const LIE = pinIn(SOURCE, "[Lie.]");
const STAY = pinIn(SOURCE, "[Stay.]");
const LEAVE = pinIn(SOURCE, "[Leave.]");

describe("PLAY and the played choices", () => {
  const withPlayer = async (
    lists: HostLists,
    run: (h: any, host: Awaited<ReturnType<typeof hostOf>>) => Promise<void>,
    source = SOURCE,
    line = TRUST,
  ) => {
    const h = await playerOf(source, line);
    try {
      await h.compile();
      await h.select(line);
      await settle(40);
      await run(h, await hostOf(h, lists));
    } finally {
      h.dispose();
    }
  };

  it("previews the ended line by the run's choices from the first preview after STOP, reported Played, and changes no pin", async () => {
    await withPlayer({ pins: [], played: [] }, async (h, host) => {
      expect(shown(h).decisions).toEqual([
        ["auto", "Knock."],
        ["auto", "Tell the truth."],
      ]);
      let answer = () => {};
      host.answering = new Promise<void>((resolve) => (answer = resolve));
      await playTo(h, ASKED, ["Lie.", "Stay."]);
      const previews = previewsOf(h);
      await h.controller.stopGame("quit");
      await h.select(lineIn(SOURCE, "The end."));
      await settle(40);
      expect(previews.length).toBeGreaterThan(0);
      answer();
      await settle(40);
      await h.select(TRUST);
      await settle(40);

      expect(previews[0]).toEqual([
        ["played", "Knock."],
        ["played", "Lie."],
        ["played", "Stay."],
      ]);
      expect(previews.flat().every(([kind]) => kind === "played")).toBe(true);
      expect(shown(h)).toEqual({
        decisions: [
          ["played", "Knock."],
          ["played", "Lie."],
        ],
        trust: -1,
      });
      const change = {
        add: [KNOCK, LIE, STAY],
        remove: [WALK, TELL, PHOTO, LEAVE],
      };
      expect(stopRecords(h)).toEqual([{ change }]);
      expect(host.requests).toEqual([{ played: change }]);
      expect(host.lists.pins).toEqual([]);
    });
  }, 120_000);

  it("a second run changes only the menus it met", async () => {
    await withPlayer(
      { pins: [], played: [KNOCK, LIE, STAY] },
      async (h, host) => {
        await playAndStop(h, ASKED, ["Show the photograph."]);
        expect(byLine(host.lists.played!)).toEqual([KNOCK, PHOTO, STAY]);
        expect(byLine(h.controller._routeChoices.told.played)).toEqual([
          KNOCK,
          PHOTO,
          STAY,
        ]);
      },
    );
  }, 120_000);

  it("a run replaces the choice at its menu where the host moved it before the worker heard", async () => {
    await withPlayer({ pins: [], played: [TELL] }, async (h, host) => {
      await playTo(h, ASKED, ["Lie."]);
      host.lists.played = [{ ...TELL, line: TELL.line + 2 }];
      await h.edit([
        {
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          text: "\n\n",
        },
      ]);
      await h.controller.stopGame("quit");
      await settle(40);
      expect(byLine(host.lists.played!)).toEqual(
        [KNOCK, LIE].map((pin) => ({ ...pin, line: pin.line + 2 })),
      );
      await h.compile();
      await h.select(TRUST + 2);
      await settle(40);
      expect(shown(h)).toEqual({
        decisions: [
          ["played", "Knock."],
          ["played", "Lie."],
        ],
        trust: -1,
      });
    });
  }, 120_000);

  it("a list the host sent while the run was stopping does not take the run's choices from the preview", async () => {
    await withPlayer({ pins: [], played: [] }, async (h, host) => {
      let answer = () => {};
      host.answering = new Promise<void>((resolve) => (answer = resolve));
      await playTo(h, ASKED, ["Lie."]);
      const stopped = h.controller.stopGame("quit");
      void h.controller.handleSetRoutePins(
        SetRoutePinsMessage.type.request({ pins: [LEAVE], played: [] }),
      );
      host.lists.pins = [LEAVE];
      await stopped;
      await h.select(TRUST);
      await settle(40);
      const followed = {
        decisions: [
          ["played", "Knock."],
          ["played", "Lie."],
        ],
        trust: -1,
      };
      expect(shown(h)).toEqual(followed);
      answer();
      await settle(40);
      expect(shown(h)).toEqual(followed);
      expect(host.lists.pins).toEqual([LEAVE]);
    });
  }, 120_000);

  it("a run played again takes its choices even where the host sent a list while it was stopping", async () => {
    await withPlayer({ pins: [], played: [] }, async (h, host) => {
      await playTo(h, ASKED, ["Lie."]);
      h.controller._options.startFrom = { file: MAIN_URI, line: TRUST };
      const restarted = h.controller.restartGame();
      host.lists.pins = [LEAVE];
      void h.controller.handleSetRoutePins(
        SetRoutePinsMessage.type.request({ pins: [LEAVE], played: [] }),
      );
      expect(await restarted).toBe(true);
      await settle(40);
      expect(byLine(host.lists.played!)).toEqual([KNOCK, LIE]);
      const { game } = h.workerState.gameState;
      expect(byLine([...game.playedChoices])).toEqual([KNOCK, LIE]);
      expect(globalIfDeclared(h.playing().vm, "trust")).toBe(-1);
    });
  }, 120_000);

  it("a run replaced by another is recorded as the next one starts", async () => {
    await withPlayer({ pins: [], played: [] }, async (h, host) => {
      await playTo(h, ASKED, ["Lie."]);
      expect(await h.controller.restartGame()).toBe(true);
      await settle(40);
      expect(byLine(host.lists.played!)).toEqual([KNOCK, LIE]);

      await choose(h, "Show the photograph.");
      const replaced = await h.link.request(PlayMessage.type, {
        program: programIdentity(h.controller._program)!,
        startFrom: { file: MAIN_URI, line: ASKED },
      });
      expect(replaced.built).toBe(true);
      expect(replaced.played.change.add).toEqual([KNOCK, PHOTO]);
      const again = await h.link.request(StopPlayMessage.type, {
        run: replaced.run,
      });
      expect(again.played.change.add).toEqual([KNOCK]);
    });
  }, 120_000);

  it("the note that a run was not kept goes when a run that chose nothing ends", async () => {
    const plain = "scene plain\n  HERO:\n    Just a beat.\nend\n";
    const source = SOURCE + "\n" + plain;
    await withPlayer(
      { pins: [], played: [] },
      async (h) => {
        await playTo(h, ASKED, ["Lie."]);
        const at = source.split("\n")[LIE.line]!.indexOf("Lie.");
        await h.edit([
          {
            range: {
              start: { line: LIE.line, character: at },
              end: { line: LIE.line, character: at + "Lie.".length },
            },
            text: "Lie to him.",
          },
        ]);
        await h.controller.stopGame("quit");
        await settle(40);
        expect(noteOf(h)).toBe(RUN_NOT_KEPT);
        await playAndStop(h, lineIn(source, "Just a beat."), []);
        expect(noteOf(h)).toBeUndefined();
      },
      source,
    );
  }, 120_000);

  it("a run that stops early keeps what it chose, and nothing for the menu left open", async () => {
    await withPlayer({ pins: [], played: [] }, async (h, host) => {
      await playAndStop(h, ASKED, ["Lie."]);
      expect(byLine(host.lists.played!)).toEqual([KNOCK, LIE]);
    });
  }, 120_000);

  it("a run started from a save records only its own choices", async () => {
    await withPlayer({ pins: [], played: [] }, async (h, host) => {
      await h.select(ASKED);
      await settle(40);
      expect(await h.controller.startGameAndApp()).toBe(true);
      await settle(40);
      await choose(h, "Lie.");
      const save = h.playing().saveHere().data;
      await h.controller.stopGame("quit");
      await settle(40);
      host.lists.played = [];
      await hostOf(h, host.lists);
      h.toPage.length = 0;

      await h.controller.playFromSave(save);
      await settle(40);
      await choose(h, "Leave.");
      await h.controller.stopGame("quit");
      await settle(40);
      expect(stopRecords(h)).toEqual([
        { change: { add: [LEAVE], remove: [STAY] } },
      ]);
    });
  }, 120_000);

  it("records an edit's own lines when the edit was not compiled before STOP", async () => {
    await withPlayer({ pins: [], played: [] }, async (h, host) => {
      await h.select(ASKED);
      await settle(40);
      expect(await h.controller.startGameAndApp()).toBe(true);
      await settle(40);
      await choose(h, "Lie.");
      await h.edit([
        {
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          text: "\n\n",
        },
      ]);
      await h.controller.stopGame("quit");
      await settle(40);
      expect(byLine(host.lists.played!)).toEqual(
        [KNOCK, LIE].map((pin) => ({ ...pin, line: pin.line + 2 })),
      );
    });
  }, 120_000);

  it.each([
    ["compiled before STOP", true],
    ["not compiled before STOP", false],
  ])(
    "a run during which a menu it chose at was edited, %s, records nothing and says so",
    async (_label, compiled) => {
      await withPlayer({ pins: [], played: [STAY] }, async (h, host) => {
        await h.select(ASKED);
        await settle(40);
        expect(await h.controller.startGameAndApp()).toBe(true);
        await settle(40);
        await choose(h, "Lie.");
        const at = SOURCE.split("\n")[LIE.line]!.indexOf("Lie.");
        await h.edit([
          {
            range: {
              start: { line: LIE.line, character: at },
              end: { line: LIE.line, character: at + "Lie.".length },
            },
            text: "Lie to him.",
          },
        ]);
        if (compiled) {
          await h.page.sendRequest(CompileProgramMessage.type, {
            textDocument: { uri: MAIN_URI },
          });
        }
        await h.controller.stopGame("quit");
        await settle(40);
        expect(stopRecords(h)).toEqual([{ lost: true }]);
        expect(host.requests).toEqual([]);
        expect(host.lists.played).toEqual([STAY]);
        expect(noteOf(h)).toBe(RUN_NOT_KEPT);
      });
    },
    120_000,
  );

  it("plans nothing again when the host sends the choices the worker holds", async () => {
    await withPlayer({ pins: [], played: [] }, async (h, host) => {
      await playAndStop(h, ASKED, ["Lie."]);
      await h.select(TRUST);
      await settle(40);
      const game = h.workerState.gameState.game;
      let searches = 0;
      const routeResumption = game.routeResumption.bind(game);
      game.routeResumption = (from: string, to: string) => {
        searches += 1;
        return routeResumption(from, to);
      };
      await h.link.request(SetRoutePinsMessage.type, {
        pins: [],
        played: [...host.lists.played!].reverse(),
      });
      await h.select(TRUST);
      await settle(40);
      expect(searches).toBe(0);

      await h.link.request(SetRoutePinsMessage.type, { pins: [], played: [] });
      await h.select(TRUST);
      await settle(40);
      expect(searches).toBeGreaterThan(0);
    });
  }, 120_000);

  it("with following off, records the run and leaves the route as it was", async () => {
    await withPlayer(
      { pins: [], played: [], followPlayed: false },
      async (h, host) => {
        const before = shown(h);
        await playAndStop(h, ASKED, ["Lie.", "Stay."]);
        await h.select(TRUST);
        await settle(40);
        expect(shown(h)).toEqual(before);
        expect(before.decisions.map(([kind]: string[]) => kind)).toEqual([
          "auto",
          "auto",
        ]);
        expect(byLine(host.lists.played!)).toEqual([KNOCK, LIE, STAY]);
        expect(h.controller._routeState.played).toBeUndefined();
      },
    );
  }, 120_000);

  it("records nothing for a host that keeps no played choices", async () => {
    await withPlayer({ pins: [] }, async (h, host) => {
      const before = shown(h);
      await playAndStop(h, ASKED, ["Lie.", "Stay."]);
      await h.select(TRUST);
      await settle(40);
      expect(shown(h)).toEqual(before);
      expect(stopRecords(h)).toEqual([undefined]);
      expect(host.requests).toEqual([]);
    });
  }, 120_000);

  it.each(HOSTS)(
    "offers to pin the run and keeps its played choices when pinned, where %s",
    async (_label, lists) => {
      await withPlayer({ ...lists }, async (h, host) => {
        await playAndStop(h, ASKED, ["Lie.", "Stay."]);
        await h.select(TRUST);
        await settle(40);
        const played = host.lists.played && [...host.lists.played];
        const { text } = await pressFoot(h);
        expect(text).toBe("Pin the 3 choices from the last run");
        expect(byLine(host.lists.pins)).toEqual([KNOCK, LIE, STAY]);
        expect(host.lists.played).toEqual(played);
        expect(shown(h).decisions).toEqual([
          ["pinned", "Knock."],
          ["pinned", "Lie."],
        ]);
      });
    },
    120_000,
  );

  it("a pin set where the run chose otherwise is taken, and the played choice is reported left for it", async () => {
    await withPlayer({ pins: [TELL], played: [] }, async (h) => {
      await playAndStop(h, ASKED, ["Lie."]);
      await h.select(TRUST);
      await settle(40);
      const decisions = h.workerState.gameState.game.previewRoute.decisions;
      expect(
        decisions.map((d: any) => [d.kind, d.text, d.playedNotFollowed]),
      ).toEqual([
        ["played", "Knock.", undefined],
        ["pinned", "Tell the truth.", "pin"],
      ]);
    });
  }, 120_000);
});

interface HostValues {
  values: StartingValues;
  played?: PlayedValues;
  followPlayed?: boolean;
}

const valuesHostOf = async (h: any, lists: HostValues) => {
  const requests: [string, any][] = [];
  const host = { lists, requests, keeps: true, answering: Promise.resolve() };
  h.controller.requestHost = async (type: any, params: any) => {
    if (type.method !== RecordPlayedValuesMessage.method) {
      return type.method === "preview/listSaves" ? { saves: [] } : {};
    }
    requests.push([type.method, params]);
    await host.answering;
    if (!host.keeps) {
      throw new Error("not kept");
    }
    lists.played = recordPlayedValues(lists.played!, params.played);
    return {};
  };
  const { values, played, followPlayed } = lists;
  await h.controller.handleSetRoutePins(
    SetRoutePinsMessage.type.request({
      pins: [],
      ...(followPlayed === undefined ? {} : { followPlayed }),
    }),
  );
  await h.controller.handleSetStartingValues(
    SetStartingValuesMessage.type.request({ values, ...(played ? { played } : {}) }),
  );
  await settle(40);
  return host;
};

const valueRecords = (h: any) =>
  h.toPage
    .filter(
      (m: any) =>
        m.method === StopPlayMessage.method && m.result?.choices !== undefined,
    )
    .map((m: any) => m.result.playedValues);

const ROUNDS = [
  "store trust = 0",
  "",
  "scene start",
  '  -> round("one")',
  "end",
  "",
  "scene round(n)",
  "  Round {n}.",
  '  -> round("two")',
  "end",
];

const DIVERTS = [
  "store trust = 0",
  "",
  "scene start",
  '  -> interrogation("nine")',
  "end",
  "",
  "scene interrogation(hour)",
  "  Where were you at {hour}?",
  "  Go on.",
  "end",
];

const LAPS = [
  "store laps = 0",
  "",
  "scene start",
  '  -> lap("one")',
  "end",
  "",
  "scene lap(n)",
  "  laps += 1",
  "  if laps < 3 then",
  '    -> lap("again")',
  "  end",
  "  Lap {n}.",
  "  Go on.",
  "end",
];

const AFTER_TUNNEL = [
  "store gold = 0",
  "",
  "scene start",
  "  -> before ->",
  '  -> interrogation("nine")',
  "end",
  "",
  "scene before",
  "  gold += 1",
  "  Passed.",
  "  ->->",
  "end",
  "",
  "scene interrogation(hour)",
  "  Where were you at {hour}?",
  "  Go on.",
  "end",
];

describe("PLAY and the played values", () => {
  const withValues = async (
    lists: HostValues,
    run: (h: any, host: Awaited<ReturnType<typeof valuesHostOf>>) => Promise<void>,
    source: readonly string[] = INTERROGATION,
    line = lineWith(source, "scene start"),
  ) => {
    const h = await playerOf(source.join("\n") + "\n", line);
    try {
      await h.compile();
      await h.select(line);
      await settle(40);
      await run(h, await valuesHostOf(h, lists));
    } finally {
      h.dispose();
    }
  };

  const SIT_DOWN = lineWith(INTERROGATION, "Sit down.");
  const ASKS = lineWith(INTERROGATION, "Where were you at");
  const sitKey = (moved = 0) =>
    `place:0:${lineWith(INTERROGATION, "[Sit.]") + moved}:${MAIN_URI}`;
  const SAT = {
    interrogation: {
      values: {
        "param:hour": '"nine"',
        "store:trust": "2",
        "visits:start": "1",
        [sitKey()]: "1",
      },
      draw: 0,
      turn: 0,
      visitedAt: { "visits:start": -1, [sitKey()]: 0 },
    },
  };

  const shownAt = async (h: any, line: number) => {
    const before = h.toRouter.length;
    await h.select(line);
    await settle(40);
    return writtenText(h.toRouter.slice(before));
  };

  const playSat = async (h: any) => {
    await playTo(h, SIT_DOWN, ["Sit."]);
    for (let i = 0; i < 20 && !h.playing().sceneArrivals.has("interrogation"); i++) {
      h.playing().clickedToContinue();
      await h.tick(1000 / 60, 2);
    }
    await settle(10);
  };

  const setFollowing = async (h: any, followPlayed: boolean) => {
    const before = h.toRouter.length;
    await h.controller.handleSetRoutePins(
      SetRoutePinsMessage.type.request({ pins: [], followPlayed }),
    );
    await settle(40);
    return writtenText(h.toRouter.slice(before));
  };

  it("previews the ended line by the run's values from the first preview after STOP, and changes no set value", async () => {
    await withValues({ values: {}, played: {} }, async (h, host) => {
      expect(await shownAt(h, ASKS)).toContain("Where were you at nil?");
      let answer = () => {};
      host.answering = new Promise<void>((resolve) => (answer = resolve));
      await playSat(h);
      const before = h.toRouter.length;
      await h.controller.stopGame("quit");
      await h.select(ASKS);
      await settle(40);
      const waiting = writtenText(h.toRouter.slice(before));
      expect(waiting).toContain("Where were you at nine?");
      answer();
      await settle(40);
      expect(writtenText(h.toRouter.slice(before))).not.toContain("nil");

      const next = lineWith(INTERROGATION, "Take your time.");
      expect(await shownAt(h, next)).toContain("Take your time.");
      expect(shown(h)).toEqual({ decisions: [], trust: 2 });
      expect(valueRecords(h)).toEqual([{ run: SAT }]);
      expect(host.requests).toEqual([[RecordPlayedValuesMessage.method, { played: SAT }]]);
      expect(host.lists.played).toEqual(SAT);
      expect(h.controller._valueFields.kept).toEqual({});
    });
  }, 120_000);

  it("a second run replaces only the scenes it arrived at", async () => {
    const attic = { values: { "store:trust": "9" } };
    await withValues(
      {
        values: {},
        played: { attic, interrogation: { values: { "store:trust": "7", "visits:attic": "3" } } },
      },
      async (h, host) => {
        await playSat(h);
        await h.controller.stopGame("quit");
        await settle(40);
        expect(host.lists.played).toEqual({ attic, ...SAT });
        expect(h.controller._valueFields.played).toEqual({ attic, ...SAT });
        await playAndStop(h, SIT_DOWN, []);
        expect(host.lists.played).toEqual({ attic, ...SAT });
        expect(host.requests).toHaveLength(1);
      },
    );
  }, 120_000);

  it("a value set is taken over the played one", async () => {
    await withValues(
      { values: { interrogation: { "store:trust": "-1" } }, played: {} },
      async (h) => {
        await playSat(h);
        await h.controller.stopGame("quit");
        await settle(40);
        const quickly = await shownAt(h, lineWith(INTERROGATION, "Quickly."));
        expect(quickly).toContain("Quickly.");
        expect(shown(h)).toEqual({ decisions: [], trust: -1 });
        expect(await shownAt(h, ASKS)).toContain("Where were you at nine?");
      },
    );
  }, 120_000);

  it("with following off, records the run and previews as before it, and following again takes it without another run", async () => {
    await withValues({ values: {}, played: {}, followPlayed: false }, async (h, host) => {
      expect(await shownAt(h, ASKS)).toContain("Where were you at nil?");
      await playSat(h);
      const before = h.toRouter.length;
      await h.controller.stopGame("quit");
      await h.select(ASKS);
      await settle(40);
      const stopped = writtenText(h.toRouter.slice(before));
      expect(stopped).toContain("Where were you at nil?");
      expect(stopped).not.toContain("nine");
      expect(host.lists.played).toEqual(SAT);

      expect(await setFollowing(h, true)).toContain("Where were you at nine?");
      expect(await setFollowing(h, false)).toContain("Where were you at nil?");
    });
  }, 120_000);

  it("records nothing for a host that keeps no played values", async () => {
    await withValues({ values: {} }, async (h, host) => {
      await playTo(h, SIT_DOWN, ["Sit."]);
      h.playing().clickedToContinue();
      await h.tick(1000 / 60, 2);
      expect([...h.playing().sceneArrivals]).toEqual([]);
      await h.controller.stopGame("quit");
      await settle(40);
      expect(valueRecords(h)).toEqual([undefined]);
      expect(host.requests).toEqual([]);
      expect(await shownAt(h, ASKS)).toContain("Where were you at nil?");
    });
  }, 120_000);

  it("a run the host does not keep leaves the preview on the values the host last sent, and says so", async () => {
    const kept = { interrogation: { values: { "param:hour": '"ten"' } } };
    await withValues({ values: {}, played: kept }, async (h, host) => {
      host.keeps = false;
      await playSat(h);
      await h.controller.stopGame("quit");
      await settle(40);
      expect(host.requests).toHaveLength(1);
      expect(await shownAt(h, ASKS)).toContain("Where were you at ten?");
      expect(h.controller._valueFields.played).toEqual(kept);
      expect(h.controller._playedNotSaved).toBe(true);
    });
  }, 120_000);

  it("values the host sent while the run was stopping do not take the run's from the preview", async () => {
    await withValues({ values: {}, played: {} }, async (h, host) => {
      let answer = () => {};
      host.answering = new Promise<void>((resolve) => (answer = resolve));
      await playSat(h);
      const stopped = h.controller.stopGame("quit");
      void h.controller.handleSetStartingValues(
        SetStartingValuesMessage.type.request({ values: {}, played: {} }),
      );
      await stopped;
      await settle(40);
      expect(await shownAt(h, ASKS)).toContain("Where were you at nine?");
      answer();
      await settle(40);
      await h.select(SIT_DOWN);
      expect(await shownAt(h, ASKS)).toContain("Where were you at nine?");
    });
  }, 120_000);

  it("a restart starts on the run's values though the worker took older ones after it stopped the run", async () => {
    const at = lineWith(ROUNDS, "Round {n}.");
    await withValues({ values: {}, played: {} }, async (h, host) => {
      host.answering = new Promise<void>(() => {});
      await playTo(h, at, []);
      for (let i = 0; i < 20 && !h.playing().sceneArrivals.has("round"); i++) {
        h.playing().clickedToContinue();
        await h.tick(1000 / 60, 2);
      }
      expect([...h.playing().sceneArrivals.keys()]).toEqual(["round"]);
      const report = HeldPlayedValues.prototype.report;
      const reported = vi
        .spyOn(HeldPlayedValues.prototype, "report")
        .mockImplementationOnce(function (this: HeldPlayedValues) {
          void h.controller.handleSetStartingValues(
            SetStartingValuesMessage.type.request({
              values: { round: { "store:trust": "1" } },
              played: {},
            }),
          );
          return report.call(this);
        });
      const before = h.toRouter.length;
      try {
        expect(await h.controller.restartGame()).toBe(true);
        await settle(40);
        expect(reported).toHaveBeenCalled();
      } finally {
        reported.mockRestore();
      }
      const restarted = writtenText(h.toRouter.slice(before));
      expect(restarted).toContain("Round two.");
      expect(restarted).not.toContain("Round nil.");
    }, ROUNDS, at);
  }, 120_000);

  it("a run whose scenes are all gone from the script is not sent to the host", async () => {
    await withValues({ values: {}, played: {} }, async (h, host) => {
      await playSat(h);
      const line = lineWith(INTERROGATION, "scene interrogation");
      const divert = lineWith(INTERROGATION, "-> interrogation");
      await h.edit(
        [line, divert].map((at) => {
          const character = INTERROGATION[at]!.indexOf("interrogation");
          return {
            range: {
              start: { line: at, character },
              end: { line: at, character: character + "interrogation".length },
            },
            text: "questioning",
          };
        }),
      );
      await h.controller.stopGame("quit");
      await settle(40);
      expect(valueRecords(h)).toEqual([undefined]);
      expect(host.requests).toEqual([]);
    });
  }, 120_000);

  it("records the lines an edit made while playing moved its options to", async () => {
    await withValues({ values: {}, played: {} }, async (h, host) => {
      await playSat(h);
      await h.edit([
        {
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          text: "\n\n",
        },
      ]);
      await h.controller.stopGame("quit");
      await settle(40);
      expect(host.lists.played!["interrogation"]!.values).toEqual({
        "param:hour": '"nine"',
        "store:trust": "2",
        "visits:start": "1",
        [sitKey(2)]: "1",
      });
    });
  }, 120_000);

  it("a run whose edited script could not be compiled records nothing and says so", async () => {
    const kept = { interrogation: { values: { "param:hour": '"ten"' } } };
    await withValues({ values: {}, played: kept }, async (h, host) => {
      await playSat(h);
      await h.edit([
        {
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          text: " ",
        },
      ]);
      h.workerState.compilerState.compiler.compile = () => ({});
      await h.controller.stopGame("quit");
      await settle(40);
      expect(valueRecords(h)).toEqual([{ lost: true }]);
      expect(host.requests).toEqual([]);
      expect(host.lists.played).toEqual(kept);
      expect(h.controller._playedNotSaved).toBe(true);
    });
  }, 120_000);

  it("a run replaced by another is recorded as the next one starts", async () => {
    await withValues({ values: {}, played: {} }, async (h, host) => {
      await playSat(h);
      expect(await h.controller.restartGame()).toBe(true);
      await settle(40);
      expect(host.lists.played).toEqual(SAT);
    });
  }, 120_000);

  it.each([
    ["the start line, loading the preview's checkpoint", DIVERTS, "scene start", true],
    ["the start line, simulating its start", DIVERTS, "scene start", false],
    ["a line past a tunnel, loading the preview's checkpoint", AFTER_TUNNEL, "-> interrogation", true],
    ["a line past a tunnel, simulating its start", AFTER_TUNNEL, "-> interrogation", false],
  ])(
    "records only the scene PLAY's line diverts to, stopped on its first line, from %s",
    async (_label, source, from, previewed) => {
      await withValues(
        { values: {}, played: {} },
        async (h, host) => {
          const line = lineWith(source, from);
          await h.select(line);
          await settle(40);
          const starts: string[] = [];
          h.workerState.player.putAtStartPoint = (built: any, route: any, id: string) => {
            for (const step of ["load", "simulate"]) {
              const run = built[step].bind(built);
              built[step] = (...args: unknown[]) => {
                starts.push(step);
                return run(...args);
              };
            }
            return putAtStartPoint(
              built,
              previewed ? route : { ...route, address: undefined },
              id,
            );
          };
          expect(await h.controller.startGameAndApp()).toBe(true);
          await settle(40);
          expect(starts[0]).toBe(previewed ? "load" : "simulate");
          expect(writtenText(h.toRouter)).toContain("Where were you at nine?");
          await h.controller.stopGame("quit");
          await settle(40);
          expect(Object.keys(host.lists.played!)).toEqual(["interrogation"]);
          expect(host.lists.played!["interrogation"]!.values["param:hour"]).toBe('"nine"');
          expect(await shownAt(h, lineWith(source, "Go on."))).toContain("Go on.");
          expect(await shownAt(h, lineWith(source, "Where were you at"))).toContain(
            "Where were you at nine?",
          );
        },
        source,
      );
    },
    120_000,
  );

  it("records a scene that runs PLAY's own line again on its way to the first line it shows", async () => {
    const line = lineWith(LAPS, "laps += 1");
    await withValues({ values: {}, played: {} }, async (h, host) => {
      await playTo(h, line, []);
      expect(writtenText(h.toRouter)).toContain("Lap again.");
      await h.controller.stopGame("quit");
      await settle(40);
      expect(host.lists.played!["lap"]!.values).toMatchObject({
        "param:n": '"again"',
        "store:laps": "2",
      });
    }, LAPS, line);
  }, 120_000);
});
