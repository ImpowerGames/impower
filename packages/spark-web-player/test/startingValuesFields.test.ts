import { describe, expect, test } from "vitest";
import type { PlayedValues } from "@impower/sparkdown/src/program/playedValues";
import {
  answered,
  changed,
  drafted,
  emptyFields,
  fieldsView,
  heldPlayed,
  hostSent,
  resetAll,
  runAnswered,
  runRecorded,
  shownPlayed,
  startChanged,
  type StartingValuesFields,
} from "../src/route/startingValuesFields";

const S = "interrogation";
const OTHER = "ending";
const first = (key: string) => (key === "store:trust" ? "0" : undefined);

const kept = (
  values: Record<string, Record<string, string>> = {},
  played?: PlayedValues,
) => hostSent(emptyFields(), values, played);

const view = (state: StartingValuesFields, start = S) =>
  fieldsView(state, start, first);

describe("the Starting values fields", () => {
  test("a field's text is its draft until it is cleared", () => {
    let state = drafted(kept(), S, "store:trust", "{ unclosed");
    expect(view(state).drafts).toEqual({ "store:trust": "{ unclosed" });
    expect(view(state, OTHER).drafts).toEqual({});
    state = drafted(state, S, "store:trust", null);
    expect(view(state).drafts).toEqual({});
    expect(state.fields.size).toBe(0);
  });

  test("a change shows at once, and the host's values take over once it kept it", () => {
    let state = drafted(kept({ [S]: { "store:trust": "1" } }), S, "store:trust", "{");
    const change = changed(state, S, { "store:trust": "2" });
    state = change.state;
    expect(view(state)).toEqual({
      values: { "store:trust": "2" },
      drafts: {},
      unsaved: {},
    });
    state = answered(state, S, change, true);
    expect(view(state).values).toEqual({ "store:trust": "2" });
    state = hostSent(state, { [S]: { "store:trust": "2" } });
    expect(view(state).values).toEqual({ "store:trust": "2" });
    expect(state.fields.size).toBe(0);
  });

  test("a change the host refused after a later change to the field leaves the later one", () => {
    let state = kept();
    const earlier = changed(state, S, { "store:trust": "2" });
    const later = changed(earlier.state, S, { "store:trust": "3" });
    state = answered(later.state, S, later, true);
    state = hostSent(state, { [S]: { "store:trust": "3" } });
    state = answered(state, S, earlier, false);
    expect(view(state)).toEqual({
      values: { "store:trust": "3" },
      drafts: {},
      unsaved: {},
    });
  });

  test("a change the host refused while a later change to the field waits for its answer leaves the later one waiting", () => {
    const earlier = changed(kept({ [S]: { "store:trust": "1" } }), S, {
      "store:trust": "2",
    });
    const later = changed(earlier.state, S, { "store:trust": "3" });
    let state = answered(later.state, S, earlier, false);
    expect(view(state)).toEqual({
      values: { "store:trust": "3" },
      drafts: {},
      unsaved: {},
    });
    state = answered(state, S, later, false);
    expect(view(state)).toEqual({
      values: { "store:trust": "1" },
      drafts: {},
      unsaved: { "store:trust": "1" },
    });
  });

  test("a change the host refused goes back to the value the host last sent, with its badge", () => {
    let state = kept({ [S]: { "store:trust": "1" } });
    const change = changed(state, S, { "store:trust": "2" });
    state = hostSent(change.state, { [S]: { "store:trust": "5" } });
    expect(view(state).values).toEqual({ "store:trust": "2" });
    state = answered(state, S, change, false);
    expect(view(state)).toEqual({
      values: { "store:trust": "5" },
      drafts: {},
      unsaved: { "store:trust": "5" },
    });
    const unset = changed(kept(), S, { "store:trust": "2" });
    expect(
      view(answered(unset.state, S, unset, false)).unsaved,
    ).toEqual({ "store:trust": "0" });
  });

  test("a failure that arrives after the panel moved to another start stays with its own start", () => {
    let state = drafted(kept({ [S]: { "store:trust": "1" } }), OTHER, "store:x", "{");
    const change = changed(state, S, { "store:trust": "2" });
    state = startChanged(change.state, OTHER);
    expect(view(state).values).toEqual({ "store:trust": "2" });
    expect(view(state, OTHER).drafts).toEqual({ "store:x": "{" });
    state = answered(state, S, change, false);
    expect(view(state, OTHER)).toEqual({ values: {}, drafts: { "store:x": "{" }, unsaved: {} });
    expect(view(state)).toEqual({
      values: { "store:trust": "1" },
      drafts: {},
      unsaved: { "store:trust": "1" },
    });
    state = startChanged(state, S);
    expect(view(state, OTHER).drafts).toEqual({});
  });

  test("× on a field holding text clears both its value and its text", () => {
    let state = drafted(kept({ [S]: { "store:trust": "2" } }), S, "store:trust", "{ unclosed");
    const change = changed(state, S, { "store:trust": null });
    state = change.state;
    expect(view(state)).toEqual({ values: {}, drafts: {}, unsaved: {} });
    state = answered(state, S, change, true);
    state = hostSent(state, {});
    expect(view(state)).toEqual({ values: {}, drafts: {}, unsaved: {} });
    expect(state.fields.size).toBe(0);
  });

  test("Reset all clears every value and every field's text of its start only", () => {
    let state = kept({
      [S]: { "store:trust": "2", "param:hour": '"nine"' },
      [OTHER]: { "store:x": "1" },
    });
    state = drafted(state, S, "store:suspect", "{");
    state = drafted(state, S, "store:trust", "{ unclosed");
    const reset = resetAll(state, S);
    expect(reset.changes).toEqual({ "store:trust": null, "param:hour": null });
    expect(view(reset.state).drafts).toEqual({});
    const cleared = changed(reset.state, S, reset.changes);
    expect(view(cleared.state).values).toEqual({});
    expect(view(cleared.state, OTHER).values).toEqual({ "store:x": "1" });
  });

  test("the host's values clear a badge for a field it now keeps, and keep text and unanswered changes", () => {
    let state = kept({ [S]: { "store:trust": "1" } });
    const refused = changed(state, S, { "store:trust": "2" });
    state = answered(refused.state, S, refused, false);
    state = drafted(state, S, "store:suspect", "{");
    const open = changed(state, S, { "param:hour": '"ten"' });
    state = hostSent(open.state, { [S]: { "store:trust": "4" } });
    expect(view(state)).toEqual({
      values: { "store:trust": "4", "param:hour": '"ten"' },
      drafts: { "store:suspect": "{" },
      unsaved: {},
    });
    state = hostSent(state, { [S]: { "store:trust": "4", "param:hour": '"ten"' } });
    expect(view(state).values).toEqual({
      "store:trust": "4",
      "param:hour": '"ten"',
    });
    expect([...state.fields.keys()]).toEqual([`${S}\nstore:suspect`]);
  });

  test("a change the host kept is the host's value at once, with no values sent back, and a later refusal goes back to it", () => {
    let state = kept({ [S]: { "store:trust": "1" } });
    const first2 = changed(state, S, { "store:trust": "2" });
    state = answered(first2.state, S, first2, true);
    expect(state.kept).toEqual({ [S]: { "store:trust": "2" } });
    expect(state.fields.size).toBe(0);
    const then3 = changed(state, S, { "store:trust": "3" });
    state = answered(then3.state, S, then3, false);
    expect(view(state)).toEqual({
      values: { "store:trust": "2" },
      drafts: {},
      unsaved: { "store:trust": "2" },
    });
  });

  test.each([
    ["a newer change kept first", (state: StartingValuesFields, older: any, newer: any) => answered(answered(state, S, newer, true), S, older, true)],
    [
      "the host's values holding a newer change, then an older change kept",
      (state: StartingValuesFields, older: any) =>
        answered(hostSent(state, { [S]: { "store:trust": "3" } }), S, older, true),
    ],
  ])("an older change kept after %s leaves the newer value", (_, settle) => {
    const earlier = changed(kept({ [S]: { "store:trust": "1" } }), S, {
      "store:trust": "2",
    });
    const later = changed(earlier.state, S, { "store:trust": "3" });
    const state = settle(later.state, earlier, later);
    expect(state.kept).toEqual({ [S]: { "store:trust": "3" } });
    expect(view(state).values).toEqual({ "store:trust": "3" });
  });

  test("an older change kept after a newer clear was kept leaves the field cleared", () => {
    const set = changed(kept({ [S]: { "store:trust": "1" } }), S, {
      "store:trust": "2",
    });
    const clear = changed(set.state, S, { "store:trust": null });
    let state = answered(clear.state, S, clear, true);
    state = answered(state, S, set, true);
    expect(view(state).values).toEqual({});
  });

  test.each([
    ["2", "2"],
    [null, "0"],
  ])("a change the host refused before an earlier change of the field to %s was kept says the field is back to %s", (value, back) => {
    const earlier = changed(kept({ [S]: { "store:trust": "1" } }), S, {
      "store:trust": value,
    });
    const later = changed(earlier.state, S, { "store:trust": "3" });
    let state = answered(later.state, S, later, false);
    expect(view(state).unsaved).toEqual({ "store:trust": "1" });
    state = answered(state, S, earlier, true);
    expect(view(state)).toEqual({
      values: value === null ? {} : { "store:trust": value },
      drafts: {},
      unsaved: { "store:trust": back },
    });
  });

  test.each([
    ["before", true],
    ["after", false],
  ])("text typed into a field %s its change is refused shows instead of the refusal until it is gone", (_, before) => {
    const change = changed(kept({ [S]: { "store:trust": "1" } }), S, {
      "store:trust": "2",
    });
    let state = before ? drafted(change.state, S, "store:trust", "{") : change.state;
    state = answered(state, S, change, false);
    state = before ? state : drafted(state, S, "store:trust", "{");
    expect(view(state)).toEqual({
      values: { "store:trust": "1" },
      drafts: { "store:trust": "{" },
      unsaved: {},
    });
    state = drafted(state, S, "store:trust", null);
    expect(view(state).unsaved).toEqual({ "store:trust": "1" });
  });

  test("text that is the field's value again, or empty in an unset field, is no text of its own", () => {
    let state = drafted(kept({ [S]: { "store:trust": "2" } }), S, "store:trust", "3");
    expect(view(state).drafts).toEqual({ "store:trust": "3" });
    state = drafted(state, S, "store:trust", "2");
    state = drafted(state, S, "store:suspect", '"x"');
    state = drafted(state, S, "store:suspect", "");
    expect(view(state).drafts).toEqual({});
    expect(state.fields.size).toBe(0);
    state = drafted(state, S, "store:trust", "3");
    state = hostSent(state, { [S]: { "store:trust": "3" } });
    expect(view(state).drafts).toEqual({});
    state = hostSent(state, { [S]: { "store:trust": "4" } });
    expect(view(state)).toEqual({
      values: { "store:trust": "4" },
      drafts: {},
      unsaved: {},
    });
  });

  test("a change the host kept while a later change to the field waits leaves the later one waiting over it", () => {
    let state = kept({ [S]: { "store:trust": "1" } });
    const earlier = changed(state, S, { "store:trust": "2" });
    const later = changed(earlier.state, S, { "store:trust": "3" });
    state = answered(later.state, S, earlier, true);
    expect(state.kept).toEqual({ [S]: { "store:trust": "2" } });
    expect(view(state).values).toEqual({ "store:trust": "3" });
    state = answered(state, S, later, false);
    expect(view(state)).toEqual({
      values: { "store:trust": "2" },
      drafts: {},
      unsaved: { "store:trust": "2" },
    });
  });
});

describe("the played values", () => {
  const PLAYED: PlayedValues = {
    [S]: { values: { "store:trust": "2", "param:hour": '"nine"', seed: "3" }, draw: 4 },
    [OTHER]: { values: { "store:x": "1" } },
  };
  const playedIn = (state: StartingValuesFields, start = S) =>
    shownPlayed(state)?.[start]?.values;

  test("are shown for the start they were brought to, unless following is off", () => {
    const state = kept({}, PLAYED);
    expect(view(state).played).toEqual(PLAYED[S]);
    expect(view(state, OTHER).played).toEqual(PLAYED[OTHER]);
    expect(view(state, "attic")).toEqual({ values: {}, drafts: {}, unsaved: {} });
    const off = { ...state, followsPlayed: false };
    expect(view(off)).toEqual({ values: {}, drafts: {}, unsaved: {} });
    expect(heldPlayed(off)).toEqual(PLAYED);
    expect(shownPlayed(kept())).toBeUndefined();
  });

  test("a played field holds what is typed in it, its played value and nothing included, until the text goes back", () => {
    let state = drafted(kept({}, PLAYED), S, "store:trust", "2");
    expect(view(state).drafts).toEqual({ "store:trust": "2" });
    state = drafted(state, S, "store:trust", "");
    expect(view(state).drafts).toEqual({ "store:trust": "" });
    state = drafted(state, S, "store:trust", null);
    expect(state.fields.size).toBe(0);
  });

  test("forgetting one shows at once, reaches the worker once the host kept it, and leaves the others", () => {
    const sent = changed(kept({}, PLAYED), S, {}, { keys: ["store:trust"] });
    expect(sent.forget).toEqual({ keys: ["store:trust"] });
    expect(playedIn(sent.state)).toEqual({ "param:hour": '"nine"', seed: "3" });
    expect(heldPlayed(sent.state)).toEqual(PLAYED);
    const state = answered(sent.state, S, sent, true);
    expect(heldPlayed(state)).toEqual({
      ...PLAYED,
      [S]: { values: { "param:hour": '"nine"', seed: "3" }, draw: 4 },
    });
    expect(state.fields.size).toBe(0);
  });

  test("a forget the host refused goes back, with its badge naming the played value", () => {
    const sent = changed(kept({}, PLAYED), S, {}, { keys: ["store:trust"] });
    let state = answered(sent.state, S, sent, false);
    expect(view(state)).toEqual({
      values: {},
      drafts: {},
      unsaved: { "store:trust": "2" },
      played: PLAYED[S],
    });
    state = hostSent(state, {}, PLAYED);
    expect(view(state).unsaved).toEqual({ "store:trust": "2" });
    state = hostSent(state, {}, { [S]: { values: { "store:trust": "5" } } });
    expect(view(state).unsaved).toEqual({});
  });

  test("a forget refused after the host sent values without them is no failure", () => {
    const sent = changed(kept({}, PLAYED), S, {}, { keys: ["store:trust"] });
    const without = { [S]: { values: { "param:hour": '"nine"' } } };
    const state = answered(hostSent(sent.state, {}, without), S, sent, false);
    expect(view(state)).toEqual({ values: {}, drafts: {}, unsaved: {}, played: without[S] });
  });

  test("a set value the host refused to clear goes back to it, over the played one", () => {
    const sent = changed(kept({ [S]: { "store:trust": "-1" } }, PLAYED), S, { "store:trust": null });
    expect(view(sent.state).values).toEqual({});
    expect(view(answered(sent.state, S, sent, false)).unsaved).toEqual({ "store:trust": "-1" });
    const set = changed(kept({}, PLAYED), S, { "store:trust": "7" });
    expect(view(answered(set.state, S, set, false)).unsaved).toEqual({ "store:trust": "2" });
  });

  test("Reset all forgets every played value of its start with the set ones", () => {
    const reset = resetAll(kept({ [S]: { "store:suspect": '"Bo"' } }, PLAYED), S);
    expect(reset.changes).toEqual({ "store:suspect": null });
    expect(reset.forget).toEqual({ keys: ["store:trust", "param:hour", "seed"], all: true });
    const sent = changed(reset.state, S, reset.changes, reset.forget);
    expect(view(sent.state)).toEqual({ values: {}, drafts: {}, unsaved: {} });
    expect(shownPlayed(sent.state)).toEqual({ [OTHER]: PLAYED[OTHER] });
    const off = resetAll({ ...kept({}, PLAYED), followsPlayed: false }, S);
    expect(off).toMatchObject({ changes: {} });
    expect(off.forget).toBeUndefined();
  });

  test("a run's record shows and reaches the worker before the host answers, stays over what the host sends meanwhile, and goes when it is not kept", () => {
    const run: PlayedValues = { [S]: { values: { "store:trust": "9" } }, [OTHER]: { values: {} } };
    const recorded = runRecorded(kept({}, PLAYED), run);
    const after = { [S]: run[S] };
    expect(shownPlayed(recorded.state)).toEqual(after);
    expect(heldPlayed(recorded.state)).toEqual(after);
    const stale = hostSent(recorded.state, {}, PLAYED);
    expect(heldPlayed(stale)).toEqual(after);
    expect(heldPlayed(runAnswered(stale, recorded.edit, true))).toEqual(after);
    expect(heldPlayed(runAnswered(stale, recorded.edit, false))).toEqual(PLAYED);
  });

  test("a forget made before the host has a run's record waits for that record", () => {
    const run: PlayedValues = {
      [S]: { values: { "param:hour": '"nine"', "store:trust": "2" } },
    };
    const recorded = runRecorded(kept({}, {}), run);
    const sent = changed(recorded.state, S, {}, { keys: ["store:trust"] });
    const stale = hostSent(sent.state, {}, {});
    expect(playedIn(stale)).toEqual({ "param:hour": '"nine"' });
    const saved = runAnswered(hostSent(stale, {}, run), recorded.edit, true);
    expect(playedIn(saved)).toEqual({ "param:hour": '"nine"' });
    const refused = answered(saved, S, sent, false);
    expect(playedIn(refused)).toEqual(run[S]!.values);
    expect(view(refused).unsaved).toEqual({ "store:trust": "2" });
    expect(playedIn(answered(saved, S, sent, true))).toEqual({ "param:hour": '"nine"' });
  });

  test("a forget the host sent after a run's record is not undone when that record is answered", () => {
    const run: PlayedValues = { [S]: { values: { "store:trust": "9" } } };
    const recorded = runRecorded(kept({}, {}), run);
    const seen = hostSent(recorded.state, {}, run);
    const forgotten = hostSent(seen, {}, {});
    expect(heldPlayed(forgotten)).toEqual({});
    expect(heldPlayed(runAnswered(forgotten, recorded.edit, true))).toEqual({});
  });
});
