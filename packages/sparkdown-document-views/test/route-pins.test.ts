import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  getPlayedChoices,
  getRoutePins,
  playedChoices,
  routePins,
  setPlayedChoicesEffect,
  setRoutePinsEffect,
} from "../src/cm-route-pins/routePins";

const script = [
  "scene interrogation",
  "  choose",
  "    * [Tell the truth.]",
  "      trust += 2",
  "    * [Lie.]",
  "      trust -= 1",
  "  end",
  "end",
].join("\n");

const pinned = () =>
  EditorState.create({
    doc: script,
    extensions: [
      routePins([
        { line: 2, offer: 1 },
        { line: 4, offer: 2 },
      ]),
    ],
  });

describe("played choices kept on their options' lines", () => {
  const LISTS = [
    { line: 2, offer: 1 },
    { line: 4, offer: 2 },
  ];
  const played = () =>
    EditorState.create({
      doc: script,
      extensions: [routePins(LISTS), playedChoices(LISTS)],
    });
  const edited = (
    change: (state: EditorState) => { from: number; to?: number; insert?: string },
  ) => {
    const state = played();
    const next = state.update({ changes: change(state) }).state;
    return { played: getPlayedChoices(next), pins: getRoutePins(next) };
  };

  it("move with their lines as pins do", () => {
    const { played, pins } = edited((state) => ({
      from: state.doc.line(2).from,
      insert: "  choose\n    * [Wait.]\n  end\n",
    }));
    expect(played).toEqual([
      { line: 5, offer: 1 },
      { line: 7, offer: 2 },
    ]);
    expect(pins).toEqual(played);
  });

  it("stay when the option's words are edited", () => {
    expect(
      edited((state) => {
        const line = state.doc.line(3);
        return { from: line.from + 7, to: line.from + 11, insert: "Say" };
      }).played,
    ).toEqual(LISTS);
  });

  it("are dropped with their line", () => {
    expect(
      edited((state) => ({
        from: state.doc.line(3).from,
        to: state.doc.line(4).from,
      })).played,
    ).toEqual([{ line: 3, offer: 2 }]);
  });

  it.each([
    ["its mark is deleted", (from: number) => ({ from: from + 4, to: from + 6 })],
    ["it is commented out", (from: number) => ({ from: from + 4, insert: "-- " })],
    ["it joins the line above", (from: number) => ({ from: from - 1, to: from })],
  ])("are dropped when the line holds no option because %s, where a pin stays", (_label, change) => {
    const { played, pins } = edited((state) => change(state.doc.line(5).from));
    expect(played).toEqual([{ line: 2, offer: 1 }]);
    expect(pins).toHaveLength(2);
  });

  const MENU = ["choose", "    * [Tell the truth.]", "    * [Lie.]", "", "    * [Wait.]", "end"].join("\n");
  const joined = (line: number, played: number[]) => {
    const state = EditorState.create({
      doc: MENU,
      extensions: [playedChoices(played.map((at) => ({ line: at, offer: 1 })))],
    });
    const from = state.doc.line(line).from;
    return getPlayedChoices(state.update({ changes: { from: from - 1, to: from } }).state);
  };

  it("never pass to another option that their line joins", () => {
    expect(joined(3, [2])).toEqual([]);
    expect(joined(3, [1, 2])).toEqual([{ line: 1, offer: 1 }]);
  });

  it("stay when an empty line above their option is removed", () => {
    expect(joined(5, [4])).toEqual([{ line: 3, offer: 1 }]);
  });

  it("are replaced by the host's list without touching the pins", () => {
    const next = played().update({
      effects: setPlayedChoicesEffect.of([{ line: 4, offer: 1 }]),
    }).state;
    expect(getPlayedChoices(next)).toEqual([{ line: 4, offer: 1 }]);
    expect(getRoutePins(next)).toEqual(LISTS);
  });
});

describe("pins kept on their options' lines", () => {
  it("move with their lines when a choose block is inserted above them", () => {
    const state = pinned();
    const at = state.doc.line(2).from;
    const inserted = "  choose\n    * [Wait.]\n  end\n";
    const next = state.update({ changes: { from: at, insert: inserted } }).state;
    expect(getRoutePins(next)).toEqual([
      { line: 5, offer: 1 },
      { line: 7, offer: 2 },
    ]);
    expect(next.doc.line(6).text).toBe("    * [Tell the truth.]");
  });

  it("stay on their line when text is inserted at the line's start", () => {
    const state = pinned();
    const at = state.doc.line(3).from;
    const next = state.update({
      changes: { from: at, insert: "  choose\n    * [Wait.]\n  end\n" },
    }).state;
    expect(getRoutePins(next)[0]).toEqual({ line: 5, offer: 1 });
    expect(next.doc.line(6).text).toBe("    * [Tell the truth.]");
  });

  it("are deleted with their line", () => {
    const state = pinned();
    const line = state.doc.line(3);
    const next = state.update({
      changes: { from: line.from, to: state.doc.line(4).from },
    }).state;
    expect(getRoutePins(next)).toEqual([{ line: 3, offer: 2 }]);
  });

  it("are deleted with their line when it goes with the line break above it", () => {
    const state = pinned();
    const next = state.update({
      changes: { from: state.doc.line(4).to, to: state.doc.line(5).to },
    }).state;
    expect(getRoutePins(next)).toEqual([{ line: 2, offer: 1 }]);
  });

  it("stay when part of their line is edited", () => {
    const state = pinned();
    const line = state.doc.line(3);
    const next = state.update({
      changes: { from: line.from + 7, to: line.from + 11, insert: "Say" },
    }).state;
    expect(getRoutePins(next)[0]).toEqual({ line: 2, offer: 1 });
  });

  it("are replaced by the host's pins", () => {
    const state = pinned();
    const next = state.update({
      effects: setRoutePinsEffect.of([{ line: 4, offer: 1 }]),
    }).state;
    expect(getRoutePins(next)).toEqual([{ line: 4, offer: 1 }]);
  });
});
