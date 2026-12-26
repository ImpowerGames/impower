import { describe, expect, it } from "vitest";
import { placeAmongKept, PlacedUnit } from "../../src/program/unitPlaces";

const orders = <T>(items: readonly T[]): T[][] =>
  items.length === 0
    ? [[]]
    : items.flatMap((item, i) =>
        orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
      );

const subsets = <T>(items: readonly T[]): T[][] =>
  items.reduce<T[][]>((all, item) => [...all, ...all.map((some) => [...some, item])], [[]]);

const keptBefore = (units: readonly PlacedUnit[], unit: PlacedUnit, kept: ReadonlySet<PlacedUnit>) =>
  units.slice(0, units.indexOf(unit)).filter((other) => kept.has(other));

const sameUnits = (a: readonly PlacedUnit[], b: readonly PlacedUnit[]) =>
  a.length === b.length && a.every((unit) => b.includes(unit));

describe("the place of a unit among the ones two compiles keep (I-2126)", () => {
  it("is the one it had exactly when the same kept units stand before it, in every order of five units kept, dropped and added", () => {
    const previous = Array.from({ length: 4 }, () => new PlacedUnit());
    const wrong: string[] = [];
    let compared = 0;
    for (const survivors of subsets(previous)) {
      const kept = new Set(survivors);
      const added = new PlacedUnit();
      for (const order of orders([...survivors, added])) {
        placeAmongKept(previous, order);
        const describeCase = () =>
          `${order.map((unit) => (unit === added ? "+" : previous.indexOf(unit))).join(" ")} of ${previous.length}`;
        for (const unit of survivors) {
          compared += 1;
          const stays = sameUnits(keptBefore(previous, unit, kept), keptBefore(order, unit, kept));
          if ((unit.place === unit.previousPlace) !== stays) {
            wrong.push(`kept ${previous.indexOf(unit)} in ${describeCase()}`);
          }
        }
        for (const unit of previous.filter((unit) => !kept.has(unit))) {
          compared += 1;
          const stays = sameUnits(keptBefore(previous, unit, kept), keptBefore(order, added, kept));
          if ((added.place === unit.previousPlace) !== stays) {
            wrong.push(`dropped ${previous.indexOf(unit)} and added in ${describeCase()}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(compared).toBeGreaterThan(500);
  });

  it("does not take a unit left out of one compile for one the next compile keeps", () => {
    const [a, b, c] = [new PlacedUnit(), new PlacedUnit(), new PlacedUnit()];
    placeAmongKept([a, b, c], [a, c]);
    placeAmongKept([a, c], [b, a, c]);
    expect(b.kept).toBe(false);
    expect([a, c].map((unit) => unit.place === unit.previousPlace)).toEqual([true, true]);
  });
});
