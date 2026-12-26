export interface PlacedUnit {
  place: number;
  previousPlace: number;
  previousIndex: number;
  kept: boolean;
}

export const UNIT_PLACE = "@unit";

export const placed = (how: string, place: number) => how.replaceAll(UNIT_PLACE, `@${place}`);

export const placeAmongKept = (
  previous: readonly PlacedUnit[],
  order: readonly PlacedUnit[],
): void => {
  previous.forEach((unit, i) => {
    unit.previousIndex = i;
    unit.kept = false;
  });
  let last = -1;
  let passed = 0;
  for (const unit of order) {
    unit.kept = unit.previousIndex > last;
    if (unit.kept) {
      last = unit.previousIndex;
      passed += 1;
    }
    unit.place = unit.kept ? 2 * passed - 1 : 2 * passed;
  }
  passed = 0;
  for (const unit of previous) {
    passed += unit.kept ? 1 : 0;
    unit.previousPlace = unit.kept ? 2 * passed - 1 : 2 * passed;
  }
};
