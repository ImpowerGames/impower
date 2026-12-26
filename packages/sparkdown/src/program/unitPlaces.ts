export class PlacedUnit {
  place = 0;
  previousPlace = 0;
  previousIndex = -1;
  kept = false;
}

export const UNIT_PLACE = "@unit";

export const placed = (how: string, place: number) => how.replaceAll(UNIT_PLACE, `@${place}`);

const PASSED_OTHER_UNITS = -1;

export const placeAmongKept = (
  previous: readonly PlacedUnit[],
  order: readonly PlacedUnit[],
): void => {
  previous.forEach((unit, i) => {
    unit.previousIndex = i;
    unit.kept = false;
  });
  for (const unit of order) {
    unit.kept = unit.previousIndex >= 0;
  }
  let rank = 0;
  for (const unit of previous) {
    if (unit.kept) {
      unit.previousIndex = rank;
      rank += 1;
    }
  }

  const sameUnitsBefore = [true];
  let passed = 0;
  let highest = -1;
  for (const unit of order) {
    if (unit.kept) {
      passed += 1;
      highest = Math.max(highest, unit.previousIndex);
      sameUnitsBefore.push(highest === passed - 1);
    }
    unit.place = unit.kept ? 2 * passed - 1 : 2 * passed;
  }

  passed = 0;
  for (const unit of previous) {
    const before = sameUnitsBefore[passed];
    passed += unit.kept ? 1 : 0;
    const place = unit.kept ? 2 * passed - 1 : 2 * passed;
    unit.previousPlace = before && sameUnitsBefore[passed] ? place : PASSED_OTHER_UNITS;
    unit.previousIndex = -1;
  }
};
