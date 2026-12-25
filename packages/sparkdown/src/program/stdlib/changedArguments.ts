export const FIRST_ARGUMENT = 0;
const LAST_ARGUMENT_OF_MOVE = 4;

export const CHANGED_ARGUMENT: ReadonlyMap<string, number> = new Map([
  ["setmetatable", FIRST_ARGUMENT],
  ["rawset", FIRST_ARGUMENT],
  ["table.insert", FIRST_ARGUMENT],
  ["table.remove", FIRST_ARGUMENT],
  ["table.sort", FIRST_ARGUMENT],
  ["table.clear", FIRST_ARGUMENT],
  ["table.freeze", FIRST_ARGUMENT],
  ["table.move", LAST_ARGUMENT_OF_MOVE],
]);
