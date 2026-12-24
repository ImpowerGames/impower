import { describe, expect, test } from "vitest";
import { pinnedOptionsOf, type RoutePlan } from "@impower/sparkdown/src/route";
import { ProgramView } from "../../../src/game/core/program/ProgramView";
import {
  previewRouteOf,
  routeMenus,
  runMeetings,
  runMenus,
} from "../../../src/game/core/route/PreviewRoutePresenter";
import { compileSrc, routeTo, URI } from "../../harness/startingValuesGame";

const SOURCE = [
  "scene start",
  "  Before.",
  "  choose",
  "    * [Apple]",
  "      Apple.",
  "    * [Pear]",
  "      Pear.",
  "  end",
  "  After.",
  "end",
];

const { program } = compileSrc(SOURCE.join("\n"));

const view = new ProgramView();
view.update(program);

const lineOf = (text: string) => SOURCE.findIndex((line) => line.includes(text));

const NONE = pinnedOptionsOf([], () => undefined);

const route = (): RoutePlan => routeTo(SOURCE, lineOf("Pear.") + 1).game.plannedRoute;

const menuOf = (taken: "Apple" | "Pear") => {
  const [menu] = routeMenus(route());
  const [apple, pear] = menu!.sources as [string, string];
  return { sources: [apple, pear], taken: taken === "Apple" ? apple : pear };
};

const pinAt = (text: string, offer: number) => ({ uri: URI, line: lineOf(text), offer });

describe("the menus a run met", () => {
  test("are the route's, then those played since, as copies", () => {
    const [planned] = routeMenus(route());
    expect(planned).toEqual(menuOf("Pear"));
    const played = menuOf("Apple");
    const menus = runMenus([planned!], [played]);
    expect(menus).toEqual([planned, played]);
    expect(menus[1]).not.toBe(played);
    expect(menus[1]!.sources).not.toBe(played.sources);
  });

  test("leave out a choice whose options have no source", () => {
    expect(routeMenus({ choices: [{ options: ["Apple"], selected: 0 }] as never })).toEqual([]);
  });

  test("become the option taken and the options passed over, each with which offer it was", () => {
    expect(runMeetings(view, [menuOf("Pear"), menuOf("Apple")], NONE)).toEqual([
      { pin: pinAt("[Pear]", 1), others: [pinAt("[Apple]", 1)] },
      { pin: pinAt("[Apple]", 2), others: [pinAt("[Pear]", 2)] },
    ]);
  });

  test("list a pinned option its menu did not offer", () => {
    const { sources, taken } = menuOf("Apple");
    const pinned = pinnedOptionsOf([pinAt("[Pear]", 1)], (uri, line) => program.chunks!.optionAt(uri, line));
    expect(runMeetings(view, [{ sources: [sources[0]!], taken }], pinned)).toEqual([
      { pin: pinAt("[Apple]", 1), others: [pinAt("[Pear]", 1)] },
    ]);
  });

  test("have no meetings when an option's line is gone, or the option taken was not on the menu", () => {
    const menu = menuOf("Apple");
    expect(runMeetings(view, [{ sources: ["-12345"], taken: "-12345" }], NONE)).toBeNull();
    expect(runMeetings(view, [{ sources: [menu.sources[1]!], taken: menu.taken }], NONE)).toBeNull();
  });
});

describe("a preview route's report", () => {
  test("places its start, its target and the option its menu took", () => {
    const report = previewRouteOf(view, route(), NONE, false);
    expect(report.start).toMatchObject({ scene: "start", location: { uri: URI } });
    expect(report.start.location.range.start.line).toBe(lineOf("scene start"));
    expect(report.target.range.start.line).toBe(lineOf("Pear."));
    expect(report.valuesStart).toBe("start");
    expect(report.decisions).toHaveLength(1);
    expect(report.decisions[0]).toMatchObject({ kind: "auto", text: "Pear", meeting: 1 });
    expect(report.decisions[0]!.options!.map((o) => [o.location.range.start.line, o.text, o.offer])).toEqual([
      [lineOf("[Apple]"), "Apple", 1],
      [lineOf("[Pear]"), "Pear", 1],
    ]);
    expect(["tunnelEnds", "unresolvedPins", "forcedLines"].filter((key) => key in report)).toEqual([]);
  });

  test("says when the target returns from its tunnel and which pins no longer sit on an option", () => {
    const lost = pinAt("Before.", 1);
    const pinned = pinnedOptionsOf([lost], (uri, line) => program.chunks!.optionAt(uri, line));
    expect(previewRouteOf(view, route(), pinned, true)).toMatchObject({
      tunnelEnds: true,
      unresolvedPins: [lost],
    });
  });

  test("starts at its first placed step without a scene to start in, and at the top of the script without either", () => {
    const planned = route();
    const absent = { ...planned, from: "nowhere", decisions: [], choices: [] };
    const placed = planned.steps.find((step) => view.scriptLocationOf(step.address) !== undefined)!;
    expect(previewRouteOf(view, absent, NONE, false).start).toEqual({
      location: view.documentLocationOf(placed.address),
    });
    const nowhere = previewRouteOf(view, { ...absent, to: -12345, steps: [] }, NONE, false);
    const top = { uri: program.uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
    expect(nowhere).toMatchObject({ start: { location: top }, target: top, decisions: [] });
  });
});
