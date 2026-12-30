import type { PlayedValueSet } from "@impower/sparkdown/src/program/playedValues";
import {
  checkStartingValue,
  definedNameOf,
  fieldId,
  fieldKeyOf,
  formatLiteral,
  isLiteralTable,
  listingItems,
  isCountKey,
  literalTableFields,
  parseLiteral,
  SEED_KEY,
  unresolvedMessage,
  unresolvedName,
  type StartingValueGroup,
  type StartingValueItem,
  type StartingValueListing,
  type StartingValueSet,
} from "@impower/sparkdown/src/program/startingValueLiterals";

export type RouteTab = "route" | "values";

export interface ValueBadge {
  status: "warning" | "error";
  message: string;
}

export interface StartingValuesViewState {
  start?: string;
  listing?: StartingValueListing;
  values: StartingValueSet;
  drafts: Record<string, string>;
  unsaved: Record<string, string>;
  played?: PlayedValueSet;
  playedNotSaved?: true;
  search: string;
  loaded?: { count: number; name: string; failed?: boolean };
}

export const emptyValuesState = (): StartingValuesViewState => ({
  values: {},
  drafts: {},
  unsaved: {},
  search: "",
});

export interface PlayedMark {
  value: string;
  applies: boolean;
  hover: string;
}

export interface ValueRow {
  key: string;
  name: string;
  line?: number;
  field: boolean;
  text: string;
  first: string;
  value?: string;
  set: boolean;
  typed: boolean;
  played?: PlayedMark;
  badge?: ValueBadge;
  item?: StartingValueItem;
  unresolved: boolean;
}

export interface ValueGroup {
  group: StartingValueGroup | "unresolved";
  label: string;
  note?: string;
  rows: ValueRow[];
}

export const GROUP_LABELS: Record<ValueGroup["group"], string> = {
  parameters: "Parameters",
  stores: "Stores",
  visits: "Visits",
  randomization: "Randomization",
  unresolved: "No longer in the script",
};

export const PLAYED_VALUE_HOVER =
  "The value your last run brought into this scene. A value you set takes priority.";

export const PLAYED_SEED_HOVER =
  "Random results go on from where your last run was when it entered this scene. A seed you set restarts the sequence.";

export const PLAYED_VALUES_NOT_SAVED = "Played values could not be saved.";

const counted = (count: number, one: string): string =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

const playedHover = (key: string, value: string, played: PlayedValueSet): string => {
  if (key === SEED_KEY) {
    return PLAYED_SEED_HOVER;
  }
  const visitedAt = played.visitedAt?.[key];
  if (!isCountKey(key) || visitedAt === undefined || played.turn === undefined) {
    return PLAYED_VALUE_HOVER;
  }
  const turns = played.turn - visitedAt;
  const when =
    turns === 0
      ? "on the turn this scene starts"
      : `${counted(turns, "turn")} before this scene`;
  return `Visited ${counted(Number(value), "time")}, ${when}. ${PLAYED_VALUE_HOVER}`;
};

const playedMark = (
  { values, played }: StartingValuesViewState,
  key: string,
): PlayedMark | undefined => {
  const value = played?.values[key];
  return played && value !== undefined
    ? {
        value,
        applies: values[key] === undefined,
        hover: playedHover(key, value, played),
      }
    : undefined;
};

const badgeOf = (
  item: StartingValueItem,
  text: string | undefined,
  first: string,
  state: StartingValuesViewState,
): ValueBadge | undefined => {
  const unsaved = state.unsaved[item.key];
  if (unsaved !== undefined) {
    return {
      status: "error",
      message: `Your change was not saved, so this is back to ${text === undefined ? first : unsaved}.`,
    };
  }
  if (text === undefined) {
    return item.group === "parameters"
      ? { status: "warning", message: "Unset, so it reads nil" }
      : undefined;
  }
  const check = checkStartingValue(item, text);
  return check.status === "ok" ? undefined : check;
};

const firstInTable = (parent: StartingValueItem, field: StartingValueItem, text: string): string => {
  const parsed = parseLiteral(text);
  const key = fieldKeyOf(field.key.slice(parent.key.length));
  if (!parsed.ok || key === undefined) {
    return field.first;
  }
  const held = isLiteralTable(parsed.value)
    ? literalTableFields(parsed.value).get(fieldId(key))
    : undefined;
  if (held) {
    return formatLiteral(held.value);
  }
  return definedNameOf(parsed.value) ? field.first : "nil";
};

export const valueGroups = (state: StartingValuesViewState): ValueGroup[] => {
  const search = state.search.trim().toLowerCase();
  const matches = (name: string) =>
    !search || name.toLowerCase().includes(search);
  const groups: ValueGroup[] = [];
  const groupOf = (group: ValueGroup["group"]) => {
    let found = groups.find((g) => g.group === group);
    if (!found) {
      found = {
        group,
        label: GROUP_LABELS[group],
        ...(group === "visits" ? { note: "before the scene starts" } : {}),
        rows: [],
      };
      groups.push(found);
    }
    return found;
  };
  const known = new Set<string>();
  for (const item of state.listing?.items ?? []) {
    const rows: ValueRow[] = [];
    const parentText = state.values[item.key] ?? state.played?.values[item.key];
    for (const [entry, field] of [
      [item, false],
      ...(item.fields ?? []).map((f) => [f, true] as const),
    ] as const) {
      known.add(entry.key);
      const draft = state.drafts[entry.key];
      const value = state.values[entry.key];
      const played = playedMark(state, entry.key);
      const text = draft ?? value ?? played?.value;
      const first =
        field && parentText !== undefined ? firstInTable(item, entry, parentText) : entry.first;
      rows.push({
        key: entry.key,
        name: entry.name,
        ...(entry.line !== undefined && entry.key.startsWith("place:")
          ? { line: entry.line + 1 }
          : {}),
        field,
        text: text ?? "",
        first,
        ...(value !== undefined ? { value } : {}),
        set: value !== undefined,
        typed: draft !== undefined,
        ...(played ? { played } : {}),
        badge: badgeOf(entry, text, first, state),
        item: entry,
        unresolved: false,
      });
    }
    const shown = rows.filter(
      (row, i) => matches(row.name) || (i > 0 && matches(item.name)),
    );
    if (shown.length > 0) {
      groupOf(item.group).rows.push(...shown);
    }
  }
  if (state.listing) {
    for (const [key, value] of Object.entries(state.values)) {
      if (known.has(key)) {
        continue;
      }
      const name = unresolvedName(key);
      if (!matches(name)) {
        continue;
      }
      groupOf("unresolved").rows.push({
        key,
        name,
        field: false,
        text: value,
        first: "",
        value,
        set: true,
        typed: false,
        badge: { status: "warning", message: unresolvedMessage(key) },
        unresolved: true,
      });
    }
  }
  return groups;
};

export const valuesSet = (state: StartingValuesViewState): number => {
  if (!state.listing) {
    return Object.keys(state.values).length;
  }
  const listed = new Set(listingItems(state.listing).map((item) => item.key));
  return Object.keys(state.values).filter((key) => listed.has(key)).length;
};

export const valuesPlayed = ({
  listing,
  values,
  played,
}: StartingValuesViewState): number => {
  const applied = Object.keys(played?.values ?? {}).filter((key) => values[key] === undefined);
  if (!listing) {
    return applied.length;
  }
  const listed = new Set(listingItems(listing).map((item) => item.key));
  return applied.filter((key) => listed.has(key)).length;
};

export const valuesOffered = (state: StartingValuesViewState): number =>
  listingItems(state.listing).length;

export const valuesStatus = (state: StartingValuesViewState): string => {
  if (!state.listing) {
    return "";
  }
  const [set, played, offered] = [valuesSet(state), valuesPlayed(state), valuesOffered(state)];
  return played > 0
    ? `${set} set, ${played} played, of ${offered} values`
    : `${set} of ${offered} values set`;
};

export const valuesTabIcon = (
  state: StartingValuesViewState,
): "sliders" | "warning" | "error" => {
  const rows = valueGroups({ ...state, search: "" }).flatMap((g) => g.rows);
  if (rows.some((row) => row.badge?.status === "error")) {
    return "error";
  }
  if (rows.some((row) => row.badge?.status === "warning")) {
    return "warning";
  }
  return "sliders";
};

export const fieldChange = (
  state: StartingValuesViewState,
  key: string,
  text: string,
  item?: StartingValueItem,
): { kind: "set"; value: string } | { kind: "clear" } | { kind: "keep" } | { kind: "invalid" } => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return state.values[key] === undefined ? { kind: "keep" } : { kind: "clear" };
  }
  if (
    !parseLiteral(trimmed).ok ||
    (item && checkStartingValue(item, trimmed).status === "error")
  ) {
    return { kind: "invalid" };
  }
  return state.values[key] === trimmed
    ? { kind: "keep" }
    : { kind: "set", value: trimmed };
};
