export const VIEW_VERBS = ["open", "close", "navigate", "clear"] as const;

export type ViewVerb = (typeof VIEW_VERBS)[number];

export const ViewVerb = {
  open: "open",
  close: "close",
  navigate: "navigate",
  clear: "clear",
} as const satisfies { [V in ViewVerb]: V };

export const isViewVerb = (value: string): value is ViewVerb =>
  (VIEW_VERBS as readonly string[]).includes(value);
