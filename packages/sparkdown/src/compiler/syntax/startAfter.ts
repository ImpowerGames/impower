export const START_AFTER = "start_after";

export const START_AFTER_VALUES = {
  resize: "The text starts when its box has its size and shape.",
  motion: "The text starts when nothing in its box is moving.",
  nothing: "The text starts when the line starts.",
} as const;

export const isStartAfterValue = (value: unknown): value is keyof typeof START_AFTER_VALUES =>
  typeof value === "string" && Object.hasOwn(START_AFTER_VALUES, value);
