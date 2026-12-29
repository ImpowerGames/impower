import { classesReadAsOniguruma } from "../../../textmate-grammar-tree/src/grammar/utils/onigurumaProperties";
import { underCondition } from "./leavingCondition";
import { hyphenateName } from "./hyphenateName.js";

export const COLOR_SCHEME_ATTRIBUTE = "data-color-scheme";

export const SHOWING_ATTRIBUTE = "data-showing";

export const PRESENCE_ATTRIBUTE = "data-presence";

export const PRESENCE_WAITING = "waiting";

export const STYLE_IMAGE_ATTRIBUTE = "data-style-image";

export const PRESENCE_STATES = ["initial", "show", "hide"] as const;

export type Presence = (typeof PRESENCE_STATES)[number];

const COLOR_SCHEME_STATE = "theme";

export const SHOWING_STATE = "showing";

export const VARIANT_STATE = "variant";

export const SPEAKER_STATE = "speaker";

export const LINE_VARIANT_ATTRIBUTE = "data-line-variant";

export const LINE_SPEAKER_ATTRIBUTE = "data-line-speaker";

export const NO_LINE_LABEL = "none";

const lineRoot =
  (attribute: string) =>
  (name: string): string =>
    name === NO_LINE_LABEL ? `[${COLOR_SCHEME_ATTRIBUTE}]:not([${attribute}])` : `[${attribute}="${name}"]`;

const LINE_LABEL = classesReadAsOniguruma(/^[\p{L}\p{N}_]+$/u);

const DEFINE_NAME = classesReadAsOniguruma(/^[_\p{L}][\p{L}\p{N}_]*(?:@[\p{L}\p{N}_]+)*$/u);

const SHOWING_NAME = classesReadAsOniguruma(/^[_\p{L}][\p{L}\p{N}_-]*(?:@[\p{L}\p{N}_][\p{L}\p{N}_-]*)*$/u);

export const GAME_WIDE_STATES: ReadonlyMap<string, { name: (text: string) => RegExp; root: (name: string) => string }> = new Map([
  [SHOWING_STATE, { name: SHOWING_NAME, root: (name: string) => `[${SHOWING_ATTRIBUTE}~="${name}"]` }],
  [VARIANT_STATE, { name: LINE_LABEL, root: lineRoot(LINE_VARIANT_ATTRIBUTE) }],
  [SPEAKER_STATE, { name: DEFINE_NAME, root: lineRoot(LINE_SPEAKER_ATTRIBUTE) }],
]);

export interface GameWideState {
  state: string;
  name: string;
  item: number;
}

export interface SelectorName {
  kind: "component" | "state";
  from: number;
  to: number;
}

export type GameWideStateName = typeof SHOWING_STATE | typeof VARIANT_STATE | typeof SPEAKER_STATE;

export type SelectorPlace =
  | { kind: "after-combinator" | "in-argument" | "in-parentheses" }
  | { kind: "in-function" | "in-prelude"; name: string };

export type SelectorRefusal = {
  state: string;
  from: number;
  to: number;
} & ({ kind: "game-wide"; place: SelectorPlace } | { kind: "at-rule-list" | "query-list" | "escape"; where: string });

const table = (entries: Record<string, string>): ReadonlyMap<string, string> => new Map(Object.entries(entries));

const presenceSelector = (presence: Presence) => {
  const marked = `[${PRESENCE_ATTRIBUTE}="${presence}"]`;
  return `:is(${marked},${marked} *)`;
};

const SELECTOR_STATE_ALIASES: ReadonlyMap<string, string> = table({
  hovered: ":hover",
  focused: ":focus",
  pressed: ":active",
  disabled: ":disabled",
  enabled: ":enabled",
  checked: ":checked",
  unchecked: ":not(:checked)",
  required: ":required",
  indeterminate: ":indeterminate",
  type_color: '[type="color"]',
  type_date: '[type="date"]',
  type_time: '[type="time"]',
  type_submit: '[type="submit"]',
  type_reset: '[type="reset"]',
  type_button: '[type="button"]',
  valid: ":valid",
  invalid: ":invalid",
  readonly: ":read-only",
  first: ":first-child",
  last: ":last-child",
  only: ":only-child",
  odd: ":nth-child(odd)",
  even: ":nth-child(even)",
  blank: ":placeholder-shown",
  before: "::before",
  after: "::after",
  placeholder: "::placeholder",
  selection: "::selection",
  marker: "::marker",
  backdrop: "::backdrop",
  opened: "[open]",
  track: "::-webkit-slider-runnable-track",
  thumb: "::-webkit-slider-thumb",
  bar: "::-webkit-progress-bar",
  fill: "::-webkit-progress-value",
  file_button: "::file-selector-button",
  picker: "::-webkit-calendar-picker-indicator",
  swatch: "::-webkit-color-swatch",
  swatch_wrapper: "::-webkit-color-swatch-wrapper",
  busy: '[aria-busy="true"]',
  latest: "[data-latest]",
  carried: "[data-carried]",
  typing: "[data-typing]",
  speaker_repeated: "[data-speaker-repeated]",
  ...Object.fromEntries(PRESENCE_STATES.map((presence) => [presence, presenceSelector(presence)])),
});

const ARGUMENT_STATE_ALIASES: ReadonlyMap<string, string> = table({
  direction: "dir",
  language: "lang",
});

export const AT_RULE_STATES: ReadonlyMap<string, string> = table({
  container: "@container",
  layer: "@layer",
  media: "@media",
  scope: "@scope",
  supports: "@supports",
  starting_style: "@starting-style",
});

const SIZE_STATES: ReadonlyMap<string, string> = table({
  container_size: "@container(max-width:",
  screen_size: "@container screen (max-width:",
});

export const SELECTOR_LIST_PSEUDO_CLASSES = ["has", "not", "is", "where", "host", "host-context"];

export const NTH_OF_PSEUDO_CLASSES = ["nth-child", "nth-last-child"];

const VALUE_PSEUDO_CLASSES = ["nth-of-type", "nth-last-of-type", "dir", "lang", "state"];

const PLAIN_PSEUDO_CLASSES = [
  "active",
  "any-link",
  "autofill",
  "checked",
  "default",
  "defined",
  "disabled",
  "empty",
  "enabled",
  "first-child",
  "first-of-type",
  "focus",
  "focus-visible",
  "focus-within",
  "fullscreen",
  "hover",
  "in-range",
  "indeterminate",
  "invalid",
  "last-child",
  "last-of-type",
  "link",
  "modal",
  "only-child",
  "only-of-type",
  "open",
  "optional",
  "out-of-range",
  "picture-in-picture",
  "placeholder-shown",
  "popover-open",
  "read-only",
  "read-write",
  "required",
  "root",
  "target",
  "user-invalid",
  "user-valid",
  "valid",
  "visited",
];

const STANDARD_PSEUDO_CLASSES: ReadonlySet<string> = new Set([
  ...PLAIN_PSEUDO_CLASSES,
  ...SELECTOR_LIST_PSEUDO_CLASSES,
  ...NTH_OF_PSEUDO_CLASSES,
  ...VALUE_PSEUDO_CLASSES,
]);

const LISTED_STATES: ReadonlySet<string> = new Set([
  COLOR_SCHEME_STATE,
  ...GAME_WIDE_STATES.keys(),
  ...SELECTOR_STATE_ALIASES.keys(),
  ...ARGUMENT_STATE_ALIASES.keys(),
  ...AT_RULE_STATES.keys(),
  ...SIZE_STATES.keys(),
  ...STANDARD_PSEUDO_CLASSES,
]);

const listedState = (name: string): string => {
  if (LISTED_STATES.has(name)) {
    return name;
  }
  const hyphenated = hyphenateName(name);
  return LISTED_STATES.has(hyphenated) ? hyphenated : name;
};

export const WRITTEN_SELECTOR_STATES: ReadonlySet<string> = new Set(
  [...LISTED_STATES].map((name) => name.replaceAll("-", "_")),
);

export const isAtRuleState = (name: string): boolean => {
  const listed = listedState(name);
  return listed === COLOR_SCHEME_STATE || AT_RULE_STATES.has(listed) || SIZE_STATES.has(listed);
};

export interface SparkleSelectorOptions {
  breakpoints: Record<string, number>;
  colorScheme: "attribute" | "media";
  root?: string;
  attributeName?: (name: string) => string;
  afterCombinator?: boolean;
}

type ArgumentKind = "selectors" | "nth" | "value";

const ARGUMENT_KINDS: ReadonlyMap<string, ArgumentKind> = new Map<string, ArgumentKind>([
  ...SELECTOR_LIST_PSEUDO_CLASSES.map((name) => [name, "selectors"] as const),
  ...NTH_OF_PSEUDO_CLASSES.map((name) => [name, "nth"] as const),
  ...VALUE_PSEUDO_CLASSES.map((name) => [name, "value"] as const),
]);

const OPTIONAL_ARGUMENT_PSEUDO_CLASSES: ReadonlySet<string> = new Set(["host"]);

export type SelectorStateArguments = "required" | "optional" | "none";

export const selectorStateArguments = (written: string): SelectorStateArguments | undefined => {
  const name = listedState(written);
  if (
    name === COLOR_SCHEME_STATE ||
    GAME_WIDE_STATES.has(name) ||
    SIZE_STATES.has(name) ||
    ARGUMENT_STATE_ALIASES.has(name)
  ) {
    return "required";
  }
  if (AT_RULE_STATES.has(name) || OPTIONAL_ARGUMENT_PSEUDO_CLASSES.has(name)) {
    return "optional";
  }
  if (SELECTOR_STATE_ALIASES.has(name)) {
    return "none";
  }
  if (STANDARD_PSEUDO_CLASSES.has(name)) {
    return ARGUMENT_KINDS.has(name) ? "required" : "none";
  }
  return undefined;
};

const WHITESPACE = /[ \t\r\n\f]+/y;
const UNESCAPED_AFTER_BACKSLASH = /[\s{};"=[]/;
const HEADER_READ = /[\s{};"=,[]/;
const LONE_BACKSLASH_AT_END = /(?:^|[^\\])(?:\\\\)*\\$/;
const escapeAt = (src: string, i: number): boolean =>
  src[i] === "\\" && i + 1 < src.length && !UNESCAPED_AFTER_BACKSLASH.test(src[i + 1]!);
const WORD = classesReadAsOniguruma(/[\p{L}\p{N}_-]+(?:@[\p{L}\p{N}_][\p{L}\p{N}_-]*)*/uy);
const NAME_START = classesReadAsOniguruma(/^[_\p{L}]/u);
const STATE = classesReadAsOniguruma(/@([_\p{L}][\p{L}\p{N}_-]*(?:@[\p{L}\p{N}_][\p{L}\p{N}_-]*)*)/uy);
const PSEUDO = classesReadAsOniguruma(/::?[\p{L}\p{N}_-]*/uy);
const QUOTED = /"(?:\\[^]|[^"\\])*"?|'(?:\\[^]|[^'\\])*'?/y;
const ATTRIBUTE = classesReadAsOniguruma(
  /#([_\p{L}][_\p{L}0-9-]*)?(?:([~|^$*]?=)("(?:\\[^]|[^"\\])*"?|'(?:\\[^]|[^'\\])*'?|(?:\\[0-9a-fA-F]{1,6}(?:\r\n|[ \t\r\n\f])?|\\[^]|[^\s"'`<>=:(){}[\],\\])*))?/uy,
);
const NTH_OF = /[ \t\r\n\f]+of(?=[ \t\r\n\f])/y;
const CLOSE_AHEAD = /[ \t\r\n\f]*[)]/y;
const SELECTOR_FUNCTION_BEFORE = classesReadAsOniguruma(/(?<![\p{L}\p{N}_-])selector$/u);
const WIDTH_FEATURE_BEFORE = classesReadAsOniguruma(/(?<![\p{L}\p{N}_-])(?:min-|max-)?width:$/u);
const ESCAPE_OR_AT = /\\[^]|@/g;
const PRELUDE_GLUE_BEFORE = new Set(["(", ":", ",", "<", ">", "=", " "]);
const PRELUDE_GLUE_AFTER = new Set([")", ":", ",", "<", ">", "="]);
const NEXT_STATE = classesReadAsOniguruma(/[ \t\r\n\f]*@[_\p{L}]/uy);
const NESTED_AT_RULES: ReadonlySet<string> = new Set(["@layer", "@scope"]);
const HELD_SELECTOR = /[^,\s]/;

const LEADING_DIGIT = classesReadAsOniguruma(/^-?[0-9][\p{L}\p{N}_-]*$/u);

const escapeAts = (text: string) => text.replace(ESCAPE_OR_AT, (match) => (match === "@" ? "\\@" : match));

class SparkleSelectorWriter {
  private i = 0;

  private positions: SelectorPlace[] = [];

  private compound = 0;

  leftFirstCompound = false;

  private item = 0;

  private seen = new Set<number>();

  private preludes: { from: number; to: number; place: SelectorPlace }[] = [];

  private itemAtRules: { state: string; rule: string; text: string; from: number; to: number }[][] = [];

  private queryLists: { state: string; from: number; to: number }[] = [];

  private heldState = false;

  readonly roots: string[] = [];

  readonly gameWideStates: GameWideState[] = [];

  readonly names: SelectorName[] = [];

  readonly presenceStates: { presence: Presence; item: number }[] = [];

  atRules: string[] = [];

  readonly refusals: SelectorRefusal[] = [];

  constructor(
    private readonly src: string,
    private readonly options: SparkleSelectorOptions,
  ) {}

  write(): string {
    let out = "";
    this.compound = this.firstCompound();
    while (this.i < this.src.length) {
      out += this.list("selectors", true);
      if (this.i < this.src.length) {
        out += this.src[this.i++];
      }
    }
    if (HELD_SELECTOR.test(out) || this.roots.length > 0 || this.heldState) {
      for (const { state, from, to } of this.queryLists) {
        this.refusals.push({
          kind: "query-list",
          state,
          where: "in a style key whose at-rule lists queries with a comma beside a selector or state",
          from,
          to,
        });
      }
      const backslash = headerReadBackslash(this.src);
      if (backslash !== undefined) {
        for (const { state, from, to } of this.itemAtRules.flat()) {
          this.refusals.push({ kind: "escape", state, where: backslash, from, to });
        }
      }
    }
    const sets = Array.from({ length: this.item + 1 }, (_, item) => {
      const rules = this.itemAtRules[item] ?? [];
      const nested = rules.filter(({ rule }) => NESTED_AT_RULES.has(rule)).map(({ text }) => text);
      const conditions = rules.filter(({ rule }) => !NESTED_AT_RULES.has(rule)).map(({ text }) => text);
      return [...nested, ...[...new Set(conditions)].sort()];
    });
    const [first = []] = sets;
    if (sets.every((set) => set.length === first.length && set.every((text, i) => text === first[i]))) {
      this.atRules = first;
    } else {
      for (const { state, from, to } of this.itemAtRules.flat()) {
        this.refusals.push({
          kind: "at-rule-list",
          state,
          where: "in a comma list whose selectors hold different at-rule states",
          from,
          to,
        });
      }
    }
    const refusedLists = this.refusals.filter(({ kind }) => kind === "query-list");
    for (const { state, from, to } of gameWideOccurrences(this.src)) {
      const swallowed =
        groupDepthAt(this.src, from) === 0 && refusedLists.some((list) => list.from <= from && from < list.to);
      if (!this.seen.has(from) && !swallowed) {
        this.refusals.push({ kind: "game-wide", state, place: this.positionAt(from), from, to });
      }
    }
    return out.trim();
  }

  private within<T>(position: SelectorPlace, write: () => T): T {
    this.positions.push(position);
    try {
      return write();
    } finally {
      this.positions.pop();
    }
  }

  private firstCompound(): number {
    return this.options.afterCombinator ? 1 : 0;
  }

  private nextCompound(item = false): void {
    if (this.positions.length === 0) {
      if (item) {
        this.item++;
        this.compound = this.firstCompound();
      } else {
        this.compound++;
        this.leftFirstCompound = true;
      }
    }
  }

  private positionAt(offset: number): SelectorPlace {
    const prelude = this.preludes.find(({ from, to }) => from <= offset && offset < to);
    return prelude?.place ?? { kind: "in-argument" };
  }

  private gameWide(state: string): string {
    const rule = GAME_WIDE_STATES.get(state)!;
    const from = this.i - state.length - 1;
    this.seen.add(from);
    const { text, close } = this.argument(() => this.value());
    const written = `@${state}(${text}${close}`;
    const place: SelectorPlace | undefined =
      this.positions.at(-1) ?? (this.compound > 0 ? { kind: "after-combinator" } : undefined);
    if (place) {
      this.refusals.push({ kind: "game-wide", state, place, from, to: this.i });
      return written;
    }
    const name = text.trim();
    if (!close || !rule.name(name).test(name)) {
      return written;
    }
    this.roots[this.item] = (this.roots[this.item] ?? "") + rule.root(name);
    this.gameWideStates.push({ state, name, item: this.item });
    return "";
  }

  private match(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.i;
    const match = pattern.exec(this.src);
    if (match) {
      this.i = pattern.lastIndex;
    }
    return match;
  }

  private list(kind: "selectors" | "raw", topLevel: boolean): string {
    const selectors = kind === "selectors";
    let out = "";
    let classNext = selectors;
    let itemStart = true;
    while (this.i < this.src.length) {
      const char = this.src[this.i]!;
      if (char === ")") {
        break;
      }
      const whitespace = this.match(WHITESPACE);
      if (whitespace) {
        if (this.src.startsWith(">>", this.i)) {
          continue;
        }
        if (selectors) {
          classNext = true;
        } else {
          out += whitespace[0];
        }
        continue;
      }
      if (this.src.startsWith(">>", this.i)) {
        this.i += 2;
        this.match(WHITESPACE);
        if (topLevel) {
          this.nextCompound();
        }
        if (!selectors) {
          out = out.trimEnd() + " ";
        } else if (!itemStart) {
          out += " ";
        } else if (topLevel) {
          out += "& ";
        }
        classNext = selectors;
        itemStart = false;
        continue;
      }
      if (char === ">" || char === "+" || char === "~" || char === ",") {
        this.i++;
        if (topLevel) {
          this.nextCompound(char === ",");
        }
        out += char;
        classNext = selectors;
        itemStart = char === ",";
        continue;
      }
      itemStart = false;
      const word = this.match(WORD(this.src));
      if (word) {
        const name = word[0];
        const component = classNext && NAME_START(name).test(name);
        if (component) {
          this.names.push({ kind: "component", from: this.i - name.length, to: this.i });
        }
        out += (component ? "." : "") + escapeAts(name);
        classNext = false;
        continue;
      }
      classNext = false;
      if (char === "@") {
        const start = this.i;
        const state = this.match(STATE(this.src));
        if (state) {
          const name = state[1]!;
          this.names.push({ kind: "state", from: start + 1, to: this.i });
          if (GAME_WIDE_STATES.has(name) && this.src[this.i] === "(") {
            out += this.gameWide(name);
            continue;
          }
          const written = this.state(name);
          if (!written.atRule) {
            out += written.text;
            continue;
          }
          const from = this.i;
          const place: SelectorPlace = { kind: "in-prelude", name: written.atRule };
          const shorthand = !AT_RULE_STATES.has(listedState(name));
          const prelude = this.within(place, () => this.prelude(written.atRule!, shorthand));
          const text = written.text + prelude.text;
          this.preludes.push({ from, to: this.i, place });
          if (this.positions.length === 0) {
            (this.itemAtRules[this.item] ??= []).push({ state: name, rule: written.atRule, text, from: start, to: this.i });
            if (name === COLOR_SCHEME_STATE || prelude.stateAfter) {
              this.heldState = true;
            }
            if (prelude.listed) {
              this.queryLists.push({ state: name, from: start, to: this.i });
            }
          } else {
            out += text;
          }
          continue;
        }
      }
      out += this.token(char);
    }
    return out;
  }

  private token(char: string): string {
    if (char === '"' || char === "'") {
      return this.match(QUOTED)![0];
    }
    if (char === "[") {
      return this.bracket();
    }
    if (char === "#") {
      return this.attribute();
    }
    if (char === ":") {
      const pseudo = this.match(PSEUDO(this.src))![0];
      return this.src[this.i] === "(" ? pseudo + this.within({ kind: "in-function", name: pseudo }, () => this.raw()) : pseudo;
    }
    if (char === "(") {
      return this.within({ kind: "in-parentheses" }, () => this.raw());
    }
    this.i++;
    return char;
  }

  private argument(inner: () => string): { text: string; close: string } {
    this.i++;
    const text = inner();
    if (this.src[this.i] === ")") {
      this.i++;
      return { text, close: ")" };
    }
    return { text, close: "" };
  }

  private enclosed(inner: () => string): string {
    const { text, close } = this.argument(inner);
    return `(${text}${close}`;
  }

  private raw(): string {
    return this.enclosed(() => this.list("raw", false));
  }

  private value(): string {
    const from = this.i;
    let depth = 0;
    while (this.i < this.src.length) {
      const char = this.src[this.i]!;
      if (char === '"' || char === "'") {
        this.match(QUOTED);
        continue;
      }
      if (char === "\\") {
        this.i += 2;
        continue;
      }
      if (char === "(") {
        depth++;
      } else if (char === ")") {
        if (depth === 0) {
          break;
        }
        depth--;
      }
      this.i++;
    }
    return this.src.slice(from, this.i).trim();
  }

  private nth(): string {
    const from = this.i;
    while (this.i < this.src.length && this.src[this.i] !== ")") {
      NTH_OF.lastIndex = this.i;
      if (NTH_OF.test(this.src)) {
        const step = this.src.slice(from, this.i).trim();
        this.i = NTH_OF.lastIndex;
        return `${step} of ${this.list("selectors", false)}`;
      }
      this.i++;
    }
    return this.src.slice(from, this.i).trim();
  }

  private bracket(): string {
    const from = this.i;
    this.i++;
    while (this.i < this.src.length && this.src[this.i] !== "]") {
      const char = this.src[this.i]!;
      if (char === '"' || char === "'") {
        this.match(QUOTED);
      } else {
        this.i += char === "\\" ? 2 : 1;
      }
    }
    this.i = Math.min(this.i + 1, this.src.length);
    return this.src.slice(from, this.i);
  }

  private attribute(): string {
    const [, name = "", operator = "", value = ""] = this.match(ATTRIBUTE(this.src))!;
    const hyphenated = hyphenateName(name);
    const attribute = hyphenated ? (this.options.attributeName?.(hyphenated) ?? hyphenated) : "";
    const quoted = value.startsWith('"') || value.startsWith("'");
    const written = quoted ? value : LEADING_DIGIT(value).test(value) ? JSON.stringify(value) : escapeAts(value);
    return `[${attribute}${operator}${written}]`;
  }

  private breakpoint(value: string): string {
    const { breakpoints } = this.options;
    return Object.prototype.hasOwnProperty.call(breakpoints, value) ? `${breakpoints[value]}px` : value;
  }

  private state(written: string): { text: string; atRule?: string } {
    const name = listedState(written);
    const called = this.src[this.i] === "(";
    if (name === COLOR_SCHEME_STATE && called) {
      const { text, close } = this.argument(() => this.value());
      return this.options.colorScheme === "media"
        ? { text: `@media(prefers-color-scheme:${text}${close}`, atRule: "@media" }
        : { text: `@${COLOR_SCHEME_STATE}(${text}${close}` };
    }
    const size = SIZE_STATES.get(name);
    if (size && called) {
      const { text, close } = this.argument(() => this.value());
      return { text: `${size}${this.breakpoint(text)}${close}`, atRule: "@container" };
    }
    const atRule = AT_RULE_STATES.get(name);
    if (atRule) {
      return { text: atRule, atRule };
    }
    const alias = SELECTOR_STATE_ALIASES.get(name);
    if (alias && !called && (PRESENCE_STATES as readonly string[]).includes(name)) {
      this.presenceStates.push({ presence: name as Presence, item: this.item });
    }
    if (alias) {
      return { text: called ? alias + this.within({ kind: "in-function", name: `@${written}` }, () => this.raw()) : alias };
    }
    const pseudo = ARGUMENT_STATE_ALIASES.get(name) ?? (STANDARD_PSEUDO_CLASSES.has(name) ? name : undefined);
    if (pseudo && called) {
      return { text: `:${pseudo}${this.within({ kind: "in-function", name: `@${written}` }, () => this.pseudoArgument(pseudo))}` };
    }
    if (pseudo && STANDARD_PSEUDO_CLASSES.has(name)) {
      return { text: `:${pseudo}` };
    }
    return { text: called ? `@${name}${this.within({ kind: "in-function", name: `@${written}` }, () => this.raw())}` : `@${name}` };
  }

  private pseudoArgument(pseudo: string): string {
    const kind = ARGUMENT_KINDS.get(pseudo);
    return kind === "selectors"
      ? this.enclosed(() => this.list("selectors", false))
      : kind === "nth"
        ? this.enclosed(() => this.nth())
        : kind === "value"
          ? this.enclosed(() => this.value())
          : this.raw();
  }

  private prelude(atRule: string, shorthand: boolean): { text: string; listed: boolean; stateAfter: boolean } {
    let out = "";
    const declarations: boolean[] = [false];
    let space = false;
    let atStart = true;
    let listed = false;
    let stateAfter = false;
    while (this.i < this.src.length) {
      const char = this.src[this.i]!;
      if (this.match(WHITESPACE)) {
        space = true;
        continue;
      }
      if (
        declarations.length === 1 &&
        (char === ")" || (char === "@" && !listed && this.stateAfter(0)) || (char === "," && shorthand))
      ) {
        break;
      }
      if (char === "@" && listed && declarations.length === 1) {
        const state = STATE(this.src);
        state.lastIndex = this.i;
        const name = state.exec(this.src)?.[1];
        if (name && (name === COLOR_SCHEME_STATE || !isAtRuleState(name))) {
          stateAfter = true;
        }
      }
      if (space) {
        const previous = out[out.length - 1];
        const glued =
          (atStart ? char === "(" : previous != null && PRELUDE_GLUE_BEFORE.has(previous)) ||
          PRELUDE_GLUE_AFTER.has(char);
        if (!glued) {
          out += " ";
        }
        space = false;
      }
      atStart = false;
      if (escapeAt(this.src, this.i)) {
        out += this.src.slice(this.i, this.i + 2);
        this.i += 2;
        continue;
      }
      if (char === "(") {
        const scope = declarations.length === 1 && atRule === "@scope";
        const condition =
          atRule === "@supports" && !declarations[declarations.length - 1] && SELECTOR_FUNCTION_BEFORE(out).test(out);
        if (scope || condition) {
          out += this.enclosed(() => this.list("selectors", false));
          continue;
        }
        declarations.push(declarations[declarations.length - 1]!);
      } else if (char === ")") {
        declarations.pop();
      } else if (char === ":") {
        declarations[declarations.length - 1] = true;
      } else if (char === "#" || char === "@") {
        this.i++;
        out += char;
        continue;
      }
      if (char === "(" || char === ")" || char === ":") {
        this.i++;
        out += char;
        continue;
      }
      if (char === "," && declarations.length === 1 && !LONE_BACKSLASH_AT_END.test(out)) {
        this.i++;
        out += ", ";
        listed = true;
        continue;
      }
      const word = this.match(WORD(this.src));
      if (word) {
        out += WIDTH_FEATURE_BEFORE(out).test(out) && this.closesNext() ? this.breakpoint(word[0]) : word[0];
        continue;
      }
      out += this.token(char);
    }
    return { text: out.trimEnd(), listed, stateAfter };
  }

  private stateAfter(skip: number): boolean {
    const nextState = NEXT_STATE(this.src);
    nextState.lastIndex = this.i + skip;
    return nextState.test(this.src);
  }

  private closesNext(): boolean {
    CLOSE_AHEAD.lastIndex = this.i;
    return CLOSE_AHEAD.test(this.src);
  }
}

const QUOTED_PART = /("(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*')/;

const COLOR_SCHEME_VARIANT = /@theme[(](light|dark)[)]/g;

const unquoted = (selector: string) =>
  selector
    .split(QUOTED_PART)
    .filter((_, i) => !(i & 1))
    .join("");

const hasNestingSelector = (selector: string) => unquoted(selector).includes("&");

const splitTopLevelCommas = (selector: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "\\") i++;
    else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      parts.push(selector.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(selector.slice(start));
  return parts;
};

const liftColorScheme = (selector: string): string => {
  if (!unquoted(selector).includes(`@${COLOR_SCHEME_STATE}(`)) {
    return selector;
  }
  return splitTopLevelCommas(selector)
    .map((part) => {
      let scheme: string | undefined;
      const rest = part
        .split(QUOTED_PART)
        .map((piece, i) =>
          i & 1
            ? piece
            : piece.replace(COLOR_SCHEME_VARIANT, (_m, s: string) => {
                scheme = s;
                return "";
              }),
        )
        .join("")
        .trim();
      if (!scheme) {
        return part.trim();
      }
      const target = !rest ? "&" : hasNestingSelector(rest) ? rest : /^[:[]/.test(rest) ? `&${rest}` : `& ${rest}`;
      return `:where([${COLOR_SCHEME_ATTRIBUTE}="${scheme}"]) ${target}`;
    })
    .join(", ");
};

const GAME_WIDE_CALL = new RegExp(`@(${[...GAME_WIDE_STATES.keys()].join("|")})[(][^()]*[)]?`, "g");

const gameWideOccurrences = (selector: string): { state: string; from: number; to: number }[] => {
  const found: { state: string; from: number; to: number }[] = [];
  let offset = 0;
  selector.split(QUOTED_PART).forEach((piece, i) => {
    if (!(i & 1)) {
      for (const match of piece.matchAll(GAME_WIDE_CALL)) {
        found.push({ state: match[1]!, from: offset + match.index, to: offset + match.index + match[0].length });
      }
    }
    offset += piece.length;
  });
  return found;
};

const HEADER_READ_NAMES: Readonly<Record<string, string>> = { " ": "a space", "\t": "a tab", "\r": "a line break", "\n": "a line break", "\f": "a form feed" };

const headerReadBackslash = (selector: string): string | undefined => {
  let quote = "";
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]!;
    if (quote) {
      if (char === "\\") i++;
      else if (char === quote) quote = "";
    } else if (char === "\\") {
      const next = selector[i + 1];
      if (next === undefined || HEADER_READ.test(next)) {
        return next === undefined ? "at the end of the key" : `before ${HEADER_READ_NAMES[next] ?? `\`${next}\``}`;
      }
      i++;
    } else if (char === '"' || char === "'") {
      quote = char;
    }
  }
  return undefined;
};

const groupDepthAt = (selector: string, offset: number): number => {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < offset; i++) {
    const char = selector[i]!;
    if (quote) {
      if (char === "\\") i++;
      else if (char === quote) quote = "";
    } else if (escapeAt(selector, i)) {
      i++;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(" || char === "[") {
      depth++;
    } else if ((char === ")" || char === "]") && depth > 0) {
      depth--;
    }
  }
  return depth;
};

const COLOR_SCHEME_ROOT = new RegExp(`^:where\\((\\[${COLOR_SCHEME_ATTRIBUTE}="(?:light|dark)"\\])\\) `);

const targetOf = (rest: string): string =>
  !rest ? "&" : hasNestingSelector(rest) ? rest : /^[:[]/.test(rest) ? `&${rest}` : `& ${rest}`;

export interface ConditionedItem {
  target: string;
  root: string;
}

const conditionedItem = (part: string, showing: string | undefined, inherited: string): ConditionedItem => {
  const rest = part.trim();
  if (!showing && !inherited) {
    return { target: rest || "&", root: "" };
  }
  const scheme = COLOR_SCHEME_ROOT.exec(rest);
  return {
    target: targetOf(scheme ? rest.slice(scheme[0].length) : rest),
    root: inherited + (scheme?.[1] ?? "") + (showing ?? ""),
  };
};

const liftShowing = (items: readonly ConditionedItem[]): string =>
  items.map(({ target, root }) => (root ? underCondition(target, root) : target)).join(", ");

export interface WrittenSparkleSelector {
  css: string;
  items: ConditionedItem[];
  atRules: string[];
  refusals: SelectorRefusal[];
  afterCombinator: boolean;
}

export const writeSparkleSelectorChecked = (
  selector: string,
  options: SparkleSelectorOptions,
): WrittenSparkleSelector => {
  const writer = new SparkleSelectorWriter(selector, options);
  const written = writer.write();
  const afterCombinator = Boolean(options.afterCombinator) || writer.leftFirstCompound;
  if (writer.refusals.length > 0) {
    return { css: written, items: [], atRules: [], refusals: writer.refusals, afterCombinator };
  }
  const lifted = options.colorScheme === "attribute" ? liftColorScheme(written) : written;
  const inherited = options.root ?? "";
  const parts = splitTopLevelCommas(lifted);
  const items = parts.map((part, item) => conditionedItem(part, writer.roots[item], inherited));
  return {
    css:
      items.some(({ root }) => root)
        ? liftShowing(items)
        : writer.atRules.length > 0 && parts.length > 1
          ? parts.map((part) => part.trim() || "&").join(", ")
          : lifted,
    items,
    atRules: writer.atRules,
    refusals: [],
    afterCombinator,
  };
};

export interface SparkleSelectorReading {
  items: string[];
  gameWideStates: GameWideState[];
  presenceStates: { presence: Presence; item: number }[];
  atRules: string[];
  afterCombinator: boolean;
  refused: boolean;
}

export const readSparkleSelector = (selector: string, afterCombinator = false): SparkleSelectorReading => {
  const writer = new SparkleSelectorWriter(selector, { breakpoints: {}, colorScheme: "attribute", afterCombinator });
  const written = writer.write();
  const after = afterCombinator || writer.leftFirstCompound;
  return writer.refusals.length > 0
    ? { items: [], gameWideStates: [], presenceStates: [], atRules: [], afterCombinator: after, refused: true }
    : {
        items: splitTopLevelCommas(written),
        gameWideStates: writer.gameWideStates,
        presenceStates: writer.presenceStates,
        atRules: writer.atRules,
        afterCombinator: after,
        refused: false,
      };
};

export const readSparkleSelectorNames = (selector: string): SelectorName[] => {
  const writer = new SparkleSelectorWriter(selector, { breakpoints: {}, colorScheme: "attribute" });
  writer.write();
  return writer.names;
};

export const writeSparkleSelector = (selector: string, options: SparkleSelectorOptions): string => {
  const { css, atRules } = writeSparkleSelectorChecked(selector, options);
  return [...atRules, css].filter(Boolean).join(" ");
};

export const sparkleBlockPreludes = ({ css, atRules }: Pick<WrittenSparkleSelector, "css" | "atRules">): string[] =>
  atRules.length > 0 && !css ? atRules : [...atRules, anchorSelfTargeted(css)];

export const anchorSelfTargeted = (selector: string): string =>
  splitTopLevelCommas(selector)
    .map((part) => {
      const trimmed = part.trim();
      if (!trimmed) return trimmed;
      return !hasNestingSelector(trimmed) && (trimmed.startsWith("[") || trimmed.startsWith(":")) ? "&" + trimmed : trimmed;
    })
    .filter(Boolean)
    .join(", ");
