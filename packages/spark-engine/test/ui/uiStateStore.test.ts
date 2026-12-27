import { describe, expect, test } from "vitest";
import * as uiModule from "../../src/game/modules/ui/classes/UIModule";
import * as records from "../../src/game/modules/ui/state/UIStateStore";
import { UIStateStore } from "../../src/game/modules/ui/state/UIStateStore";

describe("UIStateStore", () => {
  test("a passing picture stays out of the saved state and leaves the live one alone", () => {
    const store = new UIStateStore();
    store.state = { styleImage: { box: { wrote: "day" } }, text: {} };
    store.markPassing("box");
    store.markPassing("lamp");
    store.state.styleImage!["box"] = { wrote: "night", passing: true };
    store.state.styleImage!["lamp"] = { wrote: "lit" };
    expect(store.saved()).toEqual({ styleImage: { box: { wrote: "day" } }, text: {} });
    expect(store.styleImageRecords().styleImage).toEqual({ box: { wrote: "day" } });
    expect(store.state.styleImage).toEqual({ box: { wrote: "night", passing: true }, lamp: { wrote: "lit" } });
  });

  test("the first mark keeps the record from before, and a kept picture is saved as it is", () => {
    const store = new UIStateStore();
    store.state = { styleImage: { box: { wrote: "day" } } };
    store.markPassing("box");
    store.state.styleImage!["box"] = { wrote: "dusk" };
    store.markPassing("box");
    store.state.styleImage!["box"] = { wrote: "night" };
    expect(store.saved().styleImage).toEqual({ box: { wrote: "day" } });
    store.keepPassing("box");
    expect(store.saved()).toBe(store.state);
  });

  test("reverting puts the records back, and pruning forgets elements that are gone", () => {
    const store = new UIStateStore();
    store.state = { styleImage: { box: { wrote: "day" }, lamp: { wrote: "off" } } };
    store.markPassing("box");
    store.markPassing("lamp");
    store.state.styleImage = { box: { wrote: "night" }, lamp: { wrote: "on" } };
    store.keepPassingIn(new Set(["box"]));
    expect(store.passing).toBe(1);
    store.revertPassing();
    expect(store.passing).toBe(0);
    expect(store.state.styleImage).toEqual({ box: { wrote: "day" }, lamp: { wrote: "on" } });
  });

  test("the screen's records and the beat's records split the state between them", () => {
    const store = new UIStateStore();
    store.state = {
      text: { dialogue: [] },
      layout: [{ path: ["menu"] }],
      page: { entries: [], current: 0, beat: 3, key: "a" },
    };
    expect(store.contentRecords().text).toEqual({ dialogue: [] });
    expect(store.screenState()).toEqual({ layout: [{ path: ["menu"] }], page: { entries: [], current: 0 } });
  });

  test("a list of names is emptied on load, and what the engine had opened and what was closed are given back", () => {
    const store = new UIStateStore();
    store.state = {
      layout: [{ name: "hud" }, { name: "action", screen: "textbox", auto: true }] as never,
      screensClosed: ["menu"],
      text: {},
    };
    expect(store.loaded()).toEqual({ autos: ["action"], screensClosed: ["menu"] });
    expect(store.state).toEqual({ layout: [], text: {} });
    const paths = { layout: [{ path: ["textbox", "action"], auto: true as const }], screensClosed: ["menu"] };
    store.state = structuredClone(paths);
    expect(store.loaded()).toBeUndefined();
    expect(store.state).toEqual(paths);
  });

  test("image records are copies both ways, and restoring nothing clears them", () => {
    const store = new UIStateStore();
    store.state = { image: { portrait: [] }, pictureCleared: ["portrait"] };
    const taken = store.imageRecords();
    store.restoreImageRecords({});
    expect(store.state).toEqual({});
    store.restoreImageRecords(taken);
    expect(store.state).toEqual({ image: { portrait: [] }, pictureCleared: ["portrait"] });
    expect(store.state.image).not.toBe(taken.image);
  });

  test("the image records before a write are the first ones noted, until they are taken", () => {
    const store = new UIStateStore();
    expect(store.takeImageRecordsBeforeWrite()).toBeUndefined();
    store.state = { image: { portrait: [] } };
    store.noteImageRecordsBeforeWrite();
    store.state.image = {};
    store.noteImageRecordsBeforeWrite();
    expect(store.takeImageRecordsBeforeWrite()).toEqual({ image: { portrait: [] } });
    expect(store.takeImageRecordsBeforeWrite()).toBeUndefined();
  });

  test("the saved targets are those of text and pictures, each once", () => {
    const store = new UIStateStore();
    expect(store.savedTargets()).toEqual([]);
    store.state = { text: { note: [], dialogue: [] }, image: { portrait: [], note: [] }, style: { box: {} } };
    expect(store.savedTargets()).toEqual(["note", "dialogue", "portrait"]);
  });

  test("a target's saved style takes the values it is given, loses the empty ones, and is emptied by nothing", () => {
    const store = new UIStateStore();
    store.saveTargetState("style", "box", { display: "none", color: "red" });
    store.saveTargetState("style", "box", { display: null, opacity: "1" });
    store.saveTargetState("attributes", "constructor", { title: "a", "data-presence": "" });
    expect(store.state).toEqual({
      style: { box: { color: "red", opacity: "1" } },
      attributes: { ["constructor"]: { title: "a" } },
    });
    store.saveTargetState("style", "box", null);
    store.saveTargetState("style", "lamp", null);
    expect(store.state.style).toEqual({ box: {}, lamp: {} });
  });

  test("UIModule still exports the record helpers", () => {
    for (const name of [
      "pickImageRecords",
      "writeImageRecords",
      "pickStyleImageRecords",
      "writeStyleImageRecords",
    ] as const) {
      expect(uiModule[name]).toBe(records[name]);
    }
  });
});
