import { timeValue } from "../../display/storyParts";
import type { ElementNode, PropValue } from "../types/sparkleTypes";
import { directiveValueKind } from "./directives";
import { isPictureValue } from "./pictureReference";

export interface StreamSettings {
  advance: "click" | "auto";
  pause: number;
  replace: "run" | undefined;
  carry: number;
  stack: "top" | "bottom";
}

export type StreamPropName = keyof StreamSettings;

export interface StreamProp {
  values: readonly string[] | "time" | "count";
  builtIn: string | number | undefined;
}

export const STREAM_PROPS = {
  advance: { values: ["click", "auto"], builtIn: "click" },
  pause: { values: "time", builtIn: "0.4s" },
  replace: { values: ["run"], builtIn: undefined },
  carry: { values: "count", builtIn: 0 },
  stack: { values: ["top", "bottom"], builtIn: "top" },
} as const satisfies Record<StreamPropName, StreamProp>;

export const STREAM_PROP_NAMES = Object.keys(STREAM_PROPS) as StreamPropName[];

export const STREAM_TEMPLATE_PROPS = ["add", "from"] as const;

export type EntryPropName = (typeof STREAM_TEMPLATE_PROPS)[number];

export const STREAM_CHECKED_PROPS: ReadonlySet<string> = new Set([...STREAM_PROP_NAMES, ...STREAM_TEMPLATE_PROPS, "clear"]);

export type StreamPropReading<K extends StreamPropName> =
  | { valid: true; setting: StreamSettings[K] }
  | { valid: false };

const secondsOf = (value: unknown): number | undefined => {
  const written = typeof value === "number" || typeof value === "string" ? String(value) : "";
  const isTime =
    written.trim() !== "" && (Number.isFinite(Number(written)) || directiveValueKind(written) === "time");
  return isTime && Number.parseFloat(written) >= 0 ? timeValue(written) : undefined;
};

const countOf = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;

export function readStreamProp<K extends StreamPropName>(name: K, value: unknown): StreamPropReading<K> {
  const { values }: StreamProp = STREAM_PROPS[name];
  const setting =
    values === "time"
      ? secondsOf(value)
      : values === "count"
        ? countOf(value)
        : values.find((word) => word === value);
  return setting === undefined ? { valid: false } : { valid: true, setting: setting as StreamSettings[K] };
}

export function streamSettingOf<K extends StreamPropName>(name: K, value: unknown): StreamSettings[K] {
  const reading = readStreamProp(name, value);
  if (reading.valid) {
    return reading.setting;
  }
  const { builtIn }: StreamProp = STREAM_PROPS[name];
  return builtIn === undefined ? (undefined as StreamSettings[K]) : streamSettingOf(name, builtIn);
}

export type ClearMark = boolean | "live";

export const clearMarkOf = (node: ElementNode): ClearMark => {
  const clear = Object.hasOwn(node.props ?? {}, "clear") ? node.props["clear"] : undefined;
  return clear !== undefined && clear.kind !== "literal" ? "live" : clear?.value === true;
};

export const marksClear = (node: ElementNode): boolean => clearMarkOf(node) === true;

export const streamPropOf = (node: ElementNode, name: StreamPropName | EntryPropName): PropValue | undefined =>
  Object.hasOwn(node.props ?? {}, name) ? node.props[name] : undefined;

export const writtenStreamProp = (
  node: ElementNode,
  name: StreamPropName | EntryPropName,
): string | number | boolean | undefined => {
  const prop = streamPropOf(node, name);
  return prop?.kind === "literal" && !isPictureValue(prop.value) ? prop.value : undefined;
};

const isLive = (node: ElementNode, name: StreamPropName | EntryPropName): boolean =>
  (streamPropOf(node, name)?.kind ?? "literal") !== "literal";

export const liveStreamProps = (node: ElementNode): StreamPropName[] =>
  STREAM_PROP_NAMES.filter((name) => isLive(node, name));

export const liveEntryProps = (template: ElementNode): EntryPropName[] =>
  STREAM_TEMPLATE_PROPS.filter((name) => isLive(template, name));
