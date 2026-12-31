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

const STRUCTURE_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Structure.md";

const COMPONENTS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Components.md";

const WIDGETS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Widgets.md";

const heading = (level: number) =>
  `A level ${level} heading, from \`h1\`, the largest, to \`h6\`, the smallest: \`h${level} "Chapter"\`.`;

const ELEMENT_DESCRIPTIONS: Readonly<Record<string, string>> = {
  text: 'Shows text: `text "HP {player.hp}"`. With no quoted text, it is where the story writes its lines, as in `content { text }`.',
  stroke:
    'An outline for the text beside it, drawn over the same area. Write it before the `text`, with the same content: `stroke "Title"; text "Title"`.',
  span: 'A short run of text: `span "new"`.',
  image:
    'Shows an image, filling the element that holds it: `image "forest"`. With no quoted name, it is where the story shows its pictures, as in `portrait { image }`.',
  mask: 'Shows an image as a mask, filling the element that holds it: `mask "vignette"`.',
  picture:
    'An image that takes up its own space in the page, instead of filling the element that holds it as `image` does. Give its address with `#src`: `picture #src="https://example.com/map.png"`.',
  block: "A plain container whose children are placed one under another.",
  box: 'A plain container that groups its children, one under another: `box { text "Name"; input }`. Give it a class of its own, as in `box.toolbar`, to style it.',
  row: 'A container whose children stand side by side: `row #child_gap=8 { button "Yes"; button "No" }`.',
  column:
    'A container whose children stand one under another: `column #child_gap=8 { button "Play"; button "Options" }`.',
  stack:
    'A container whose children lie on top of each other, the last one in front: `stack { image "map"; text "You are here" }`.',
  overlay:
    'A layer that covers the element holding it, in front of what is written before it: `box { image "map"; overlay { text "You are here" } }`.',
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
  select:
    "A menu that shows the picked `option` and opens to show the rest: `select #value={size} @change={ size = event.value } { option \"Small\"; option \"Large\" }`.",
  option:
    'One entry of a `select`: `option "Easy" #value="easy"`. Without `#value`, its value is its text.',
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

  form: "Groups the controls the player fills in together. Each control keeps what they enter through its own `@input` or `@change`.",
  fieldset: "Groups related controls of a `form`. A `legend` written first names the group.",
  legend: 'The name of a `fieldset`: `legend "Difficulty"`.',
  foldout:
    'A part the player opens and closes by clicking its label: `foldout "Details" { text "…" }`. The quoted text becomes the label, an element named `foldoutlabel` that a style can target with `(> foldoutlabel) { … }`. `#open=true` starts it open.',
  modal:
    "A dialog over the whole screen that dims what is behind it. It shows while `#open` is true: `modal #open={asking} { article { text \"Quit?\" } }`.",
};

const COMPONENT_DESCRIPTIONS: Readonly<Record<string, string>> = {
  card: 'A panel that sets its children apart from the page: `card { h3 "Map"; text "You are here." }`.',
  badge: 'A small label that marks something, such as a count: `badge "3"`.',
  nav: 'A bar of links, with one `list` for each group of them: `nav { list { item { link "Home" } } }`.',
  grid: 'Places its children side by side, in columns of equal width: `grid { card "One"; card "Two" }`.',
  group: 'Joins the controls inside it into one bar: `group { input #placeholder="Name"; button "Go" }`.',
  container: "Centers its children in the page and keeps them from growing too wide to read.",
  prose: 'Sets longer text for reading: `prose { paragraph "It was late." }`.',
  hint: 'A short, quiet line of help: `hint "Press space to go on"`.',
  dropdown:
    'A button that opens a menu below it: `dropdown "Theme" { list { item { link "Dark" @click=go_dark } } }`. The quoted text is its label, and `#open=true` starts it open. To let the player pick a value from a list of `option` elements, use `select`.',
  search:
    'A text field for looking something up: `search #placeholder="Find an item" #value={query} @input={ query = event.value }`. Quoted text labels it.',
  fileinput: 'A button that lets the player choose a file: `fileinput "Portrait"`. The quoted text labels it.',
};

const GUIDED_ELEMENTS: ReadonlyMap<string, string> = new Map([
  ...["box", "row", "column", "stack", "overlay"].map(
    (name) => [name, `[Containers](${STRUCTURE_GUIDE}#names-and-plain-containers)`] as const,
  ),
  ...["input", "slider", "checkbox", "select", "option", "button", "link"].map(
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

const documentationOf = (description: string, guide: string | undefined): MarkupContent => ({
  kind: MarkupKind.Markdown,
  value: [description, ...(guide ? [guide] : [])].join("\n\n"),
});

const builtinElementDocumentation = (name: string): MarkupContent | undefined =>
  Object.hasOwn(ELEMENT_DESCRIPTIONS, name)
    ? documentationOf(ELEMENT_DESCRIPTIONS[name]!, GUIDED_ELEMENTS.get(name))
    : undefined;

type Components = NonNullable<SparkProgram["sparkle"]>["components"];

const builtinComponentDocumentation = (name: string, components: Components): MarkupContent | undefined =>
  Object.hasOwn(COMPONENT_DESCRIPTIONS, name) && (!components || (Object.hasOwn(components, name) && components[name]!.builtin))
    ? documentationOf(COMPONENT_DESCRIPTIONS[name]!, `[Built-in components](${COMPONENTS_GUIDE}#45-the-built-in-components)`)
    : undefined;

export const componentCompletions = (components: Components): CompletionItem[] =>
  Object.keys(components ?? COMPONENT_DESCRIPTIONS).map((label) => {
    const documentation = builtinComponentDocumentation(label, components);
    return {
      label,
      kind: CompletionItemKind.Class,
      labelDetails: { description: "component" },
      ...(documentation && { documentation }),
    };
  });

export const builtinElementCompletions = (): CompletionItem[] =>
  Object.keys(ELEMENT_DESCRIPTIONS).map((label) => ({
    label,
    kind: CompletionItemKind.Property,
    labelDetails: { description: "element" },
    documentation: builtinElementDocumentation(label),
  }));

const ELEMENT_BODIES = nodeNameSet(["LuauLayout", "LuauComponent"]);

const ELEMENT_NAMES = nodeNameSet(["BuiltinComponentName", "LuauSparkleElementName"]);

export const getBuiltinElementHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
): Hover | null => {
  const stack = getStack<SparkdownNodeName>(tree, document.offsetAt(position), 1);
  const node = stack.find((candidate) => ELEMENT_NAMES.has(candidate.name));
  if (!node || !stack.some((candidate) => ELEMENT_BODIES.has(candidate.name))) {
    return null;
  }
  const name = document.read(node.from, node.to);
  const components = program?.sparkle?.components;
  const contents =
    builtinComponentDocumentation(name, components) ??
    (components && Object.hasOwn(components, name) ? undefined : builtinElementDocumentation(name));
  return contents ? { contents, range: document.range(node.from, node.to) } : null;
};
