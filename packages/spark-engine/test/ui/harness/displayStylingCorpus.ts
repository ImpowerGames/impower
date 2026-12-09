import MARK_PAIRING from "@impower/sparkdown/test/compiler/fixtures/mark-pairing-corpus.json";
import { parseSource } from "@impower/sparkdown/test/compiler/grammarSnapshot";
import {
  treeScopeStackAt,
  vscodeScopeStacksPerChar,
} from "@impower/sparkdown/test/compiler/scopeEquality";
import { readStoryTag } from "@impower/sparkdown/src/display/storyTags";
import type { Cell } from "./displayStyleHarness";

interface Part {
  target: string;
  sources: string[];
  aligned?: boolean;
}

export interface Case {
  label: string;
  body: string;
  parts?: Part[];
}

const action = (body: string): Case => ({
  label: body,
  body,
  parts: [{ target: "action", sources: [body] }],
});

const MARKS: Record<string, string> = {
  bold: "*",
  italic: "/",
  underline: "_",
  strike: "-",
  centered: "^",
  wavy: "~~",
  shaky: "::",
};

const PAIRS: Case[] = Object.values(MARKS).flatMap((outer) => [
  ...Object.values(MARKS)
    .filter((inner) => inner !== outer)
    .map((inner) => action(`A ${outer}a ${inner}b${inner} c${outer} D`)),
  action(`A ${outer}a \`b\` c${outer} D`),
]);

const ANIMATIONS_INSIDE: Case[] = ["**", "*", "/", "_", "-", "^"].flatMap((outer) => [
  action(`A ${outer}a ~~b ::c:: d~~ e${outer} F`),
  action(`A ${outer}a ::b ~~c~~ d:: e${outer} F`),
]);

const TAGS_AS_MARKS: Case[] = [
  ["*", "b=1"],
  ["**", "b=2"],
  ["/", "i=1"],
  ["_", "u=1"],
  ["-", "s"],
  ["^", "align=center"],
  ["~~", "wavy"],
  ["~~~", "wavy=2"],
  ["::", "shaky"],
].flatMap(([mark, tag]) => {
  const name = tag!.split("=")[0]!;
  return [action(`A ${mark}word${mark} here.`), action(`A <${tag}>word</${name}> here.`)];
});

const LINE_BREAKS: Case[] = [
  action("A <b>First \\ second"),
  action("A *First \\ second*"),
  action("A <u>a -b \\ c- d"),
  action("A _a -b- c_ d"),
];

export const CORPUS: Case[] = [
  ...PAIRS,
  ...ANIMATIONS_INSIDE,
  ...TAGS_AS_MARKS,
  ...LINE_BREAKS,
  action("The room is quiet."),
  action("A <b> /* note */ bold after a comment."),
  action("<align=center>One <align=left>Two</align></align> end."),
  action("A *word* here."),
  action("A **word** here."),
  action("A ***word*** here."),
  action("A _word_ here."),
  action("A __word__ here."),
  action("A ^word^ here."),
  action("A ~~wavy~~ word."),
  action("A ~~~slow~~~ word."),
  action("A ::shaky:: word."),
  action("Nested *_both_* end."),
  action("A **a *b* c** d"),
  action("A *a **b** c* d"),
  action("A ~~a **b** c~~ d"),
  action("A __a_ b__ c"),
  action("A ^^a^ b^^ c"),
  action("A ***a* b** c"),
  action("A ***a** b* c"),
  action("A **a*b** c"),
  action("A x*y*z here"),
  action("A 2^3^4 here"),
  action("A *rest of line"),
  action("A **rest of line"),
  action("A _rest of line"),
  action("A ~~rest of line"),
  action("*far {x} away* now"),
  action("A **{x}** b"),
  action("A *a {x}"),
  action("A ***bi {x} c*** d"),
  action("A ***a* {x}** end"),
  action("Esc \\*literal\\* end."),
  action("A *b\\* c* d"),
  action("A \\\\*b* c"),
  action("A `raw *x*` b"),
  action("A *`b`* c"),
  action("A `b"),
  action("A *b `c* d` e"),
  action("A *a `far {x} away` b* c"),
  action("A *a `far {x -- c} away` b* c"),
  action(`A ${"_".repeat(40)}long${"_".repeat(40)} B`),
  action("**bold /* c */ more** end"),
  action("*a /* c */ b* c"),
  action("A <b>word</b> here."),
  action("A <b2>word</b2> here."),
  action("A *a <u>b</u> c* d"),
  action("A <i>*a* b</i> c"),
  action("A **a <speed=0.5>b** c"),
  action("A <color=red>_a_</color> <x> b"),
  action("A <wait=1>*b* <p=2>c"),
  action("A *a <b>b* c</b> d"),
  {
    label: "a dialogue line with a span around an interpolation",
    body: "NOVA: Hi *there {x}* now",
    parts: [
      { target: "character_name", sources: ["NOVA"] },
      { target: "dialogue", sources: ["Hi *there {x}* now"] },
    ],
  },
  {
    label: "a styled character name",
    body: "*NOVA*: Hey",
    parts: [
      { target: "character_name", sources: ["*NOVA*"] },
      { target: "dialogue", sources: ["Hey"] },
    ],
  },
  {
    label: "a styled cue parenthetical",
    body: "NOVA (*sad*): Hey",
    parts: [
      { target: "character_name", sources: ["NOVA"] },
      { target: "character_parenthetical", sources: ["(*sad*)"], aligned: true },
      { target: "dialogue", sources: ["Hey"] },
    ],
  },
  {
    label: "a block dialogue with a styled parenthetical and an unclosed span on each line",
    body: "NOVA:\n    (*softly*)\n    Line *one\n    Line two* x",
    parts: [
      { target: "character_name", sources: ["NOVA"] },
      {
        target: "dialogue",
        sources: ["(*softly*)", "Line *one", "Line two* x"],
        aligned: true,
      },
    ],
  },
];

const SCOPE_STYLES: [scope: string, style: string][] = [
  ["markup.other.bold.sd", "bold"],
  ["markup.other.italic.sd", "italic"],
  ["markup.other.underline.sd", "underline"],
  ["constant.character.escape.centered.sd", "centered"],
  ["markup.emphasis.tilde.sd", "wavy"],
  ["markup.emphasis.colon.sd", "shaky"],
  ["markup.other.strikethrough.sd", "strike"],
];

const TAG_STYLES: Record<string, (argument: string | undefined) => string | undefined> = {
  b: () => "bold",
  i: () => "italic",
  u: () => "underline",
  s: () => "strike",
  align: (argument) => (argument?.trim() === "center" ? "centered" : undefined),
  wavy: () => "wavy",
  shaky: () => "shaky",
};

const LINE_ENDS = new Set(["Break", "Carry", "Chain", "Newline"]);

const stylesOfScopes = (scopes: string[], tagged: readonly string[] = []): string => {
  const styles = SCOPE_STYLES.filter(([scope]) => scopes.includes(scope)).map(
    ([, style]) => style,
  );
  if (scopes.filter((scope) => scope.startsWith("markup.raw.")).length >= 2) {
    styles.push("raw");
  }
  return [...new Set([...styles, ...tagged])].sort().join(" ");
};

const taggedStyles = (
  source: string,
  tags: Map<number, string>,
  lineEnds: Set<number>,
  suppressions: { opens: Set<number>; closes: Set<number> },
): string[][] => {
  const out: string[][] = [];
  let open: { name: string; style: string | undefined }[] = [];
  let beforeSuppression: typeof open | undefined;
  for (let i = 0; i < source.length; i++) {
    if (lineEnds.has(i)) open = [];
    if (suppressions.opens.has(i)) beforeSuppression = [...open];
    if (suppressions.closes.has(i) && beforeSuppression) {
      open = beforeSuppression;
      beforeSuppression = undefined;
    }
    const content = tags.get(i);
    if (content !== undefined) {
      const tag = readStoryTag(content);
      if (tag.known && tag.name in TAG_STYLES) {
        if (tag.closes) {
          const index = open.findLastIndex((entry) => entry.name === tag.name);
          if (index >= 0) open.splice(index, 1);
        } else {
          open.push({ name: tag.name, style: TAG_STYLES[tag.name]!(tag.argument) });
        }
      }
    }
    const align = open.findLastIndex((entry) => entry.name === "align");
    out.push(open.flatMap((entry, index) => (entry.style && (entry.name !== "align" || index === align) ? [entry.style] : [])));
  }
  return out;
};

export async function grammarCells(source: string, from: number, to: number) {
  return cellsBetween(await grammarReading(source), source, from, to);
}

export async function grammarReading(source: string) {
  return { ...treeReading(source), vscode: await vscodeScopeStacksPerChar(source) };
}

export function treeReading(source: string): GrammarReading {
  const tree = parseSource(source);
  const hidden = new Set<number>();
  const values = new Map<number, number>();
  const tags = new Map<number, string>();
  const lineEnds = new Set<number>();
  const suppressions = { opens: new Set<number>(), closes: new Set<number>() };
  const cursor = tree.cursor();
  do {
    const name = cursor.name;
    const from = name === "Chain" ? source.indexOf("\\", cursor.from) : cursor.from;
    if (
      /^Span(Open|Close)Mark$/.test(name) ||
      /^Escape_c[135]$/.test(name) ||
      /^SparkdownBlockComment(OnLine)?$/.test(name) ||
      name === "TextCommand" ||
      name === "Chain"
    ) {
      for (let i = from; i < cursor.to; i++) hidden.add(i);
    }
    if (name === "TextCommand") {
      tags.set(cursor.from, source.slice(cursor.from + 1, cursor.to - 1));
    }
    if (LINE_ENDS.has(name)) {
      lineEnds.add(from);
    }
    if (name === "ChoiceSuppression") {
      suppressions.opens.add(cursor.from);
    }
    if (name === "ChoiceInnerText") {
      suppressions.closes.add(cursor.from);
    }
    if (name === "LuauInterpolatedStringExpression") {
      values.set(cursor.from, cursor.to);
    }
  } while (cursor.next());
  return { tree, vscode: [], hidden, values, tagged: taggedStyles(source, tags, lineEnds, suppressions) };
}

interface GrammarReading {
  tree: ReturnType<typeof parseSource>;
  vscode: string[][];
  hidden: Set<number>;
  values: Map<number, number>;
  tagged: string[][];
}

export function cellsBetween(
  { tree, vscode, hidden, values, tagged }: GrammarReading,
  source: string,
  from: number,
  to: number,
) {
  const tree_: Cell[] = [];
  const vsc: Cell[] = [];
  for (let i = from; i < to; ) {
    const valueEnd = values.get(i);
    const treeStyle = stylesOfScopes(treeScopeStackAt(tree, i), tagged[i]);
    const vscStyle = stylesOfScopes(vscode[i] ?? [], tagged[i]);
    if (valueEnd != null) {
      for (const char of "plain") {
        tree_.push({ char, style: treeStyle });
        vsc.push({ char, style: vscStyle });
      }
      i = valueEnd;
      continue;
    }
    if (!hidden.has(i)) {
      tree_.push({ char: source[i]!, style: treeStyle });
      vsc.push({ char: source[i]!, style: vscStyle });
    }
    i++;
  }
  return { tree: tree_, vscode: vsc };
}

export const PAIRING_LINES = (MARK_PAIRING as { lines: { line: string }[] }).lines
  .map(({ line }) => line)
  .filter((line) => !/[<>]|\[\[|\(\(/.test(line));

export const SUPPRESSION_OPEN = "punctuation.definition.template-expression.begin.choice.suppression.sd";
export const SUPPRESSION_CLOSE = "punctuation.definition.template-expression.end.choice.suppression.sd";

export const CHOICE_CORPUS: string[] = [
  "Go *far* now",
  "Go [*far*] now",
  "Go [far] *now*",
  "Go **a** [_b_] ^c^ d",
  "Go ~~a~~ [::b::] `c` d",
  "Go *far {x} away* now",
  "Go [*far {x}*] now",
  "Go [a] *b {x} c* d",
  "Go *far away",
  "Go [*far] away",
  "Go [far] *away",
  "Go *a* [b] c",
  "Go [a *b] c* d",
  "Cross *far [away] now* x",
  "Go *far [away* now] x",
  "Go [far *away] now* x",
  "Go _a [b] c_ d",
  "Go **a [b** c] d",
  "Go [a ~~b] c~~ d",
  "Go ^a [b] c^ d",
  "Go ::a [b] c:: d",
  "Go `a [b] c` d",
  "Go *a [b]*",
  "Go [*a] b*",
  "Go *{x} [b] {x}* end",
  "Go *a **b [c** d] e* f",
  "Go *a `far {x -- c} away` b* now",
  "Go *a `far {[[a]]} away` b* now",
  "Go `far {\"->\"} away` now",
  "Go [`far {t[1]} away`] now",
  "Go `far {[[a [[ b]]} away` now",
  "Go `far {\"}->\"} away` now",
  "Go `far [a] away` now",
  "Go `far -> next` now",
  "Go [`far ] away`] now",
  "Go `far [away` now] then",
  "Go [far `away] now` then",
  "Go `far { ({ { {x} } })[1] } away` now",
  "Go `far {[[a } -> next} away` now",
  "Go `far [away] now",
  "Go [a] `b -> next` now",
  "Go [```a -> next ] b```] now",
  "Go [```a ] b``` now",
  "Go x`a` now",
  "Go (`a` now",
  "Go [`a` now",
  "Go x^a^ y",
  "Go x~~a~~ y",
  "Go \\[a] [b] c",
  "Go [a\\] b] c",
  "Go *a* [b *c] d",
  "Go *x [*b*] c",
  "Go [a *b] *c* d",
  "Go <b>far</b> now",
  "Go [<b>far</b>] *now*",
  "Go *a <x>b* [c <i>d] e",
  "<i>Go [c </i>d] e",
  "Go [c <i>d] <b>e",
  ...["*", "**", "/", "_", "-", "^", "~~", "::", "`"].flatMap((mark) => [
    `Go ${mark}a [b${mark} c] d`,
    `Go ${mark}a [b] c${mark} d`,
    `Go [a ${mark}b] c${mark} d`,
  ]),
];
