import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { nodeNameSet } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type MarkupContent,
  type Position,
} from "vscode-languageserver";

const ELEMENTS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Elements.md";

const WIDGETS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Widgets.md";

const heading = (level: number) =>
  `A level ${level} heading, from \`h1\`, the largest, to \`h6\`, the smallest: \`h${level} "Chapter"\`.`;

const ELEMENT_DESCRIPTIONS: Readonly<Record<string, string>> = {
  text: 'Shows text: `text "HP {player.hp}"`. With no quoted text, it is where the story writes its lines, as in `dialogue { text }`.',
  stroke:
    'An outline for the text beside it, drawn over the same area. Write it before the `text`, with the same content: `stroke "Title"; text "Title"`.',
  span: 'A short run of text: `span "new"`.',
  image:
    'Shows an image, filling the element that holds it: `image "forest"`. With no quoted name, it is where the story shows its pictures, as in `portrait { image }`.',
  mask: 'Shows an image as a mask, filling the element that holds it: `mask "vignette"`.',
  picture:
    'An image that takes up its own space in the page, instead of filling the element that holds it as `image` does. Give its address with `#src`: `picture #src="https://example.com/map.png"`.',
  block: "A plain container whose children are placed one under another.",
  scroller:
    'A container the player can scroll with the pointer. Give it a height, and `#overflow_y="auto"`, for its children to scroll.',

  button: 'A button. `@click` runs when the player presses it: `button "Save" @click=save`.',
  link: 'Underlined text the player can click: `link "Back" @click=go_back`. `#href` gives it an address to open.',
  label: "Text that names a control. Write the control inside it, and a click on the text goes to the control.",
  input:
    'A one-line text field: `input #value={name} @input={ name = event.value }`. `#placeholder` is the hint shown while it is empty, and quoted text labels it.',
  textarea:
    "A text field of several lines: `textarea #value={notes} @input={ notes = event.value }`. `#placeholder` is the hint shown while it is empty.",
  slider:
    'A range the player drags along: `slider "Volume" #min=0 #max=100 #value={volume} @input={ volume = event.value }`.',
  checkbox:
    'A box the player ticks: `checkbox "Mute" #checked={muted} @change={ muted = event.checked }`.',
  switch:
    'A checkbox drawn as an on/off switch: `switch "Mute" #checked={muted} @change={ muted = event.checked }`.',
  radio:
    'One choice of several. Give the choices of one group the same `#name`, and only one of them can be picked: `radio "Easy" #name="difficulty" #value="easy"`.',
  dropdown:
    "A menu that shows the picked `option` and opens to show the rest: `dropdown #value={size} @change={ size = event.value } { option \"Small\"; option \"Large\" }`.",
  option:
    'One entry of a `dropdown`: `option "Easy" #value="easy"`. Without `#value`, its value is its text.',
  progress:
    "A bar that shows how much is done: `progress #value={loaded} #max=100`. Without `#value`, it moves to show that something is happening.",

  list: 'A list without marks, whose entries are `item` elements: `list { item "Rope"; item "Lamp" }`. `list.bulleted` puts a dot before each one.',
  orderedlist:
    'A numbered list, whose entries are `item` elements: `orderedlist { item "Mix"; item "Bake" }`.',
  item: 'One entry of a `list` or an `orderedlist`: `item "Rope"`.',

  table:
    "A table. It holds a `tablehead`, a `tablebody` and a `tablefoot`, each holding `tablerow` elements: `table { tablebody { tablerow { cell \"Rope\"; cell \"2\" } } }`.",
  tablehead:
    "The heading rows of a `table`, shown above its body: `tablehead { tablerow { head \"Item\"; head \"Count\" } }`.",
  tablebody: "The main rows of a `table`: `tablebody { tablerow { cell \"Rope\"; cell \"2\" } }`.",
  tablefoot:
    "The closing rows of a `table`, such as a total, shown below its body: `tablefoot { tablerow { cell \"Total\"; cell \"2\" } }`.",
  tablerow:
    "One row of a `tablehead`, a `tablebody` or a `tablefoot`. It holds a `head` or a `cell` for each column.",
  head: 'A heading cell in a `tablerow`, which names a column or a row: `head "Item"`.',
  cell: 'A cell in a `tablerow`: `cell "Rope"`. `#colspan=2` makes it two columns wide.',

  h1: heading(1),
  h2: heading(2),
  h3: heading(3),
  h4: heading(4),
  h5: heading(5),
  h6: heading(6),
  paragraph: 'A paragraph, with space below it: `paragraph "Long ago…"`.',
  strong: 'Important text, shown in bold: `strong "Do not open"`.',
  emphasis: 'Stressed text, shown in italics: `emphasis "now"`.',
  small: 'Fine print, a little smaller than the text around it: `small "Terms apply"`.',
  sub: 'Text set a little below the line: `sub "2"`.',
  sup: 'Text set a little above the line: `sup "2"`.',
  code: 'Code, in a fixed-width font: `code "x = 1"`.',
  kbd: 'A key to press, drawn as a key: `kbd "Esc"`.',
  preformatted: "Text whose spaces and line breaks are shown as written.",
  quote: 'A quotation, set off by a line down its left side: `quote { text "To be"; citation "Hamlet" }`.',
  citation: 'The source of a quotation, shown in italics: `citation "Hamlet"`.',
  divider: "A horizontal line between two parts of a page.",

  article:
    "A panel for a piece that stands on its own. A `header` and a `footer` written directly inside it become its top and bottom bars.",
  section: "A part of a page, with space below it.",
  header: "The top of a page, or of the `article` that holds it.",
  footer: "The bottom of a page, or of the `article` that holds it.",
  figure: "A picture or a diagram together with its `caption`.",
  caption: 'The caption of a `figure`: `caption "The old map"`.',

  form: "Groups the controls the player fills in together. `@submit` runs when they send the form, by pressing its button or Enter in a field.",
  fieldset: "Groups related controls of a `form`. A `legend` written first names the group.",
  legend: 'The name of a `fieldset`: `legend "Difficulty"`.',
  foldout:
    'A part the player opens and closes by clicking its label: `foldout "Details" { text "…" }`. The quoted text becomes the label, an element named `foldoutlabel` that a style can target with `(> foldoutlabel) { … }`. `#open=true` starts it open.',
  modal:
    "A dialog over the whole screen that dims what is behind it. It shows while `#open` is true: `modal #open={asking} { article { text \"Quit?\" } }`.",
};

const GUIDED_ELEMENTS: ReadonlyMap<string, string> = new Map([
  ...["input", "slider", "checkbox", "dropdown", "option", "button", "link"].map(
    (name) => [name, `[Interactive Widgets](${WIDGETS_GUIDE})`] as const,
  ),
  ...["list", "orderedlist", "item"].map(
    (name) => [name, `[Lists](${ELEMENTS_GUIDE}#282-lists)`] as const,
  ),
  ...["table", "tablehead", "tablebody", "tablefoot", "tablerow", "head", "cell"].map(
    (name) => [name, `[Tables](${ELEMENTS_GUIDE}#283-tables)`] as const,
  ),
  ["foldout", `[Foldouts](${ELEMENTS_GUIDE}#284-foldouts)`] as const,
]);

const builtinElementDocumentation = (name: string): MarkupContent | undefined => {
  if (!Object.hasOwn(ELEMENT_DESCRIPTIONS, name)) {
    return undefined;
  }
  const guide = GUIDED_ELEMENTS.get(name);
  return {
    kind: MarkupKind.Markdown,
    value: [ELEMENT_DESCRIPTIONS[name]!, ...(guide ? [guide] : [])].join("\n\n"),
  };
};

export const builtinElementCompletions = (): CompletionItem[] =>
  Object.keys(ELEMENT_DESCRIPTIONS).map((label) => ({
    label,
    kind: CompletionItemKind.Property,
    labelDetails: { description: "element" },
    documentation: builtinElementDocumentation(label),
  }));

const ELEMENT_BODIES = nodeNameSet(["LuauView", "LuauComponent", "LuauScreen"]);

export const getBuiltinElementHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
): Hover | null => {
  const stack = getStack<SparkdownNodeName>(tree, document.offsetAt(position), 1);
  const node = stack.find((candidate) => candidate.name === "BuiltinComponentName");
  if (!node || !stack.some((candidate) => ELEMENT_BODIES.has(candidate.name))) {
    return null;
  }
  const name = document.read(node.from, node.to);
  if (Object.hasOwn(program?.sparkle?.components ?? {}, name)) {
    return null;
  }
  const contents = builtinElementDocumentation(name);
  return contents ? { contents, range: document.range(node.from, node.to) } : null;
};
