import { syntaxTree } from "@codemirror/language";
import type { EditorState, Line, Text } from "@codemirror/state";
import { Extension, Facet, Range, RangeSet, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { VSCodeLanguageSupport } from "@impower/codemirror-vscode-language/src";
import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { cueVariant, isFlowBlockPart, isStatement, nodeAfter, nodeBefore } from "@impower/sparkdown/src/compiler/syntax";
import { SyntaxNode, SyntaxNodeRef, Tree } from "@lezer/common";
import type { ScreenplayConfig } from "../../../../../sparkdown-screenplay/src/types/ScreenplayConfig";
import type { ScreenplayTokenType } from "../../../../../sparkdown-screenplay/src/types/ScreenplayTokenType";
import { PAGE_POSITIONS } from "../../../../../sparkdown-screenplay/src/constants/PAGE_POSITIONS";
import type { FormattedText } from "../../../../../sparkdown-screenplay/src/types/FormattedText";
import { GLUED_ALTERNATOR_BLOCKS } from "../../../../../sparkdown-screenplay/src/utils/alternativeMarks";
import { isLineWords, isStandaloneBareParenthetical, printedLineStart } from "../../../../../sparkdown-screenplay/src/utils/leadingLinePieces";
import { blankLineTest, printsAsBlankLine } from "../../../../../sparkdown-screenplay/src/utils/printsAsBlankLine";
import { SOURCE_COLOR } from "../../../../../sparkdown-screenplay/src/utils/styleText";
import {
  type PageInsert,
  type PageRow,
  type PrintedRange,
  type PrintedName,
  type PrintedRowStart,
  type PrintedScene,
  screenplayPageLayout,
} from "../../../../../sparkdown-screenplay/src/utils/screenplayPageLayout";
import GRAMMAR from "../../../../../sparkdown/language/sparkdown.language-grammar.json";
import CollapseWidget from "../classes/widgets/CollapseWidget";
import DialogueWidget, {
  DialogueSpec,
} from "../classes/widgets/DialogueWidget";
import HiddenLineWidget from "../classes/widgets/HiddenLineWidget";
import InsertedRowWidget, { type InsertedRowPiece } from "../classes/widgets/InsertedRowWidget";
import InsertedTextWidget from "../classes/widgets/InsertedTextWidget";
import LineBreakWidget from "../classes/widgets/LineBreakWidget";
import NameWidget from "../classes/widgets/NameWidget";
import PageBreakWidget from "../classes/widgets/PageBreakWidget";
import PrintedParagraphWidget, { type PrintedPart } from "../classes/widgets/PrintedParagraphWidget";
import { PREVIEW_FONT_SIZE } from "../constants/PREVIEW_THEME";
import { escapeHtml } from "./getFormattedHTML";
import { printedLineStyle, printedNameStyle, printedTitlePage } from "./screenplayGeometry";
import type { TitleRegionHeights } from "../../../../../sparkdown-screenplay/src/utils/titlePageLayout";
import TitlePageWidget, {
  TitlePageSpec,
} from "../classes/widgets/TitlePageWidget";
import { CollapseSpec } from "../types/CollapseSpec";
import { MarkSpec } from "../types/MarkSpec";
import { MarkupContent } from "../types/MarkupContent";
import { NameSpec } from "../types/NameSpec";
import { PageBreakSpec } from "../types/PageBreakSpec";
import { ReplaceSpec } from "../types/ReplaceSpec";
import { RevealSpec } from "../types/RevealSpec";
import {
  screenplayConfigField,
  screenplayPicksField,
  screenplayRowField,
  screenplayScenesBeforeField,
} from "./screenplaySettings";

type DecorationSpec =
  | ReplaceSpec
  | RevealSpec
  | CollapseSpec
  | DialogueSpec
  | TitlePageSpec
  | MarkSpec
  | PageBreakSpec
  | NameSpec;

const DIALOGUE_TAGS: Record<string, ScreenplayTokenType> = {
  character: "dialogue_character",
  dialogue: "dialogue_content",
  parenthetical: "dialogue_parenthetical",
};

const getDialogueLineStyle = (config: ScreenplayConfig | undefined, type: string, position?: "l" | "r") =>
  `display: block; opacity: 1; ${printedLineStyle(config, { tag: DIALOGUE_TAGS[type] ?? "dialogue_content", position })}`;

const LANGUAGE_NAME = "sparkdown";

const LANGUAGE_SUPPORT = new VSCodeLanguageSupport(LANGUAGE_NAME, GRAMMAR);

export const debugDecorations = (
  decorations: RangeSet<Decoration>,
  state: EditorState,
) => {
  const iter = decorations.iter(0);
  while (iter.value) {
    console.log(
      iter.from,
      iter.to,
      JSON.stringify(state.sliceDoc(iter.from, iter.to)),
      iter.value,
    );
    iter.next();
  }
};

const createRevealDecorations = (doc: Text, from: number, to?: number) => {
  const lineDecorations: Range<Decoration>[] = [];
  const startLineNumber = doc.lineAt(from).number;
  const endLineNumber = doc.lineAt(to ?? from).number;
  for (let i = startLineNumber; i <= endLineNumber; i++) {
    lineDecorations.push(
      Decoration.line({
        attributes: { style: "opacity: 1" },
      }).range(doc.line(i).from),
    );
  }
  return lineDecorations;
};

const createDecorations = (
  doc: Text,
  spec: DecorationSpec,
): Range<Decoration>[] => {
  if (spec.type === "mark") {
    return [
      Decoration.mark({
        attributes: spec.attributes,
      }).range(spec.from, spec.to),
    ];
  }
  if (spec.type === "reveal") {
    return createRevealDecorations(doc, spec.from, spec.to);
  }
  if (spec.type === "collapse") {
    if (spec.separator) {
      return [
        Decoration.line({
          class: "collapse",
        }).range(doc.lineAt(spec.from).from),
      ];
    }
    return [
      Decoration.replace({
        widget: new CollapseWidget(spec),
        block: true,
      }).range(spec.from, spec.to),
    ];
  }
  if (spec.type === "page_break") {
    return [
      Decoration.replace({
        widget: new PageBreakWidget(spec),
        block: true,
      }).range(spec.from, spec.to),
    ];
  }
  if (spec.type === "name") {
    return [
      Decoration.replace({
        widget: new NameWidget(spec),
        block: true,
      }).range(spec.from, spec.to),
    ];
  }
  if (spec.type === "title_page") {
    return [
      Decoration.replace({
        widget: new TitlePageWidget(spec),
      }).range(spec.from, spec.to),
    ];
  }
  if (spec.type === "dialogue") {
    if (spec.grid) {
      return [
        ...createRevealDecorations(doc, spec.from, spec.to),
        Decoration.replace({
          widget: new DialogueWidget(spec),
          block: true,
        }).range(spec.from, spec.to),
      ];
    } else {
      const blocks = spec.blocks[0];
      if (blocks) {
        return blocks.map((b) =>
          Decoration.line({
            attributes: b.attributes,
          }).range(doc.lineAt(b.from).from),
        );
      }
    }
  }
  if (spec.type === "replace") {
    return [Decoration.replace({}).range(spec.from, spec.to)];
  }
  return [];
};

export const SCREENPLAY_LANGUAGE_SUPPORT = LANGUAGE_SUPPORT;

interface CachedPageLayout {
  settings: string;
  blankPositions: Set<number>;
  printed: number[];
  actionStarts: number[];
  inserts: PageInsert[];
  rows: PageRow[];
  printedLines: { at: number; lines: FormattedText[][] }[];
  ranges: PrintedRange[];
  scenes: PrintedScene[];
  wrapStarts: PrintedRowStart[];
  names: PrintedName[];
  titleRows: TitleRegionHeights;
}

const printedStyle = (piece: FormattedText) => ({
  source: piece.color === SOURCE_COLOR,
  style: [
    piece.bold ? "font-weight: bold;" : "",
    piece.italic ? "font-style: italic;" : "",
    piece.underline || piece.strike
      ? `text-decoration:${piece.underline ? " underline" : ""}${piece.strike ? " line-through" : ""};`
      : "",
  ].join(""),
});

const alignedStyle = (align: string) => `display: block; text-align: ${align};`;

const TRAILING_SPACE_STYLE = "display: none;";

const hangingLineStyle = (width: number) => `padding-left: ${width}ch; box-sizing: border-box;`;

const hangingMarkStyle = (width: number) => `margin-left: -${width}ch; white-space: pre;`;

const printedPieceHtml = (piece: FormattedText, hang?: number) => {
  const { source, style } = printedStyle(piece);
  const shown = `${style}${hang ? hangingMarkStyle(hang) : ""}`;
  return `<span${source ? ' class="sp-source"' : ""}${shown ? ` style="${shown}"` : ""}>${escapeHtml(piece.text)}</span>`;
};

const printedLineHtml = (line: FormattedText[]) => {
  const hang = line[0]?.hang;
  let html = "";
  for (let start = 0; start < line.length; ) {
    const align = line[start]!.align ?? "";
    let end = start;
    let pieces = "";
    while (end < line.length && (line[end]!.align ?? "") === align) {
      pieces += printedPieceHtml(line[end]!, line[end]!.hang);
      end++;
    }
    html += align ? `<span style="${alignedStyle(align)}">${pieces}</span>` : pieces;
    start = end;
  }
  return hang ? `<div style="${hangingLineStyle(hang)}">${html}</div>` : `<div>${html}</div>`;
};

const printedHtml = (lines: FormattedText[][]) => lines.map(printedLineHtml).join("");

const printedLineRows = (line: FormattedText[]) => {
  let rows = 0;
  let align: string | undefined;
  for (const piece of line) {
    if ((piece.align ?? "") !== align) {
      align = piece.align ?? "";
      rows++;
    }
    if (piece.text === "\n") rows++;
  }
  return rows;
};

const pageLayoutCache = new WeakMap<Tree, CachedPageLayout>();

const cachedPageLayout = (tree: Tree, doc: Text, config: ScreenplayConfig | undefined, scenesBefore: number) => {
  const settings = `${scenesBefore}:${JSON.stringify(config ?? {})}`;
  const cached = pageLayoutCache.get(tree);
  if (cached && cached.settings === settings) {
    return cached;
  }
  const layout = screenplayPageLayout(tree, doc.toString(), config, scenesBefore);
  const result = {
    settings,
    blankPositions: new Set(layout.blankLines),
    printed: layout.printed,
    actionStarts: layout.actionStarts,
    inserts: layout.inserts,
    rows: layout.rows,
    printedLines: layout.printedLines,
    ranges: layout.ranges,
    scenes: layout.scenes,
    wrapStarts: layout.wrapStarts,
    names: layout.names,
    titleRows: layout.titleRows,
  };
  pageLayoutCache.set(tree, result);
  return result;
};

export const decorate = (
  state: EditorState,
  from: number = 0,
  to?: number,
  treeOverride?: import("@lezer/common").Tree,
  countsBreaks = true,
) => {
  let prevDialogueSpec: DialogueSpec | undefined = undefined;
  const decorations: Range<Decoration>[] = [];
  const doc = state.doc;
  const config = state.field(screenplayConfigField, false);
  const picks = state.field(screenplayPicksField, false);
  const scenesBefore = state.field(screenplayScenesBeforeField, false) ?? 0;
  const row = state.field(screenplayRowField, false) ?? PREVIEW_FONT_SIZE;

  const declarationName = (nodeRef: SyntaxNodeRef, child: SparkdownNodeName) => {
    const cursor = nodeRef.node.cursor();
    while (cursor.next() && cursor.from < nodeRef.to) {
      if (cursor.name === child) {
        return doc.sliceString(cursor.from, cursor.to).trim();
      }
    }
    return "";
  };

  const blockEnd = (nodeRef: SyntaxNodeRef) =>
    doc.sliceString(nodeRef.from, nodeRef.to).endsWith("\n")
      ? nodeRef.to - 1
      : nodeRef.to;

  const findBlockContentEnd = (from: number, to: number): number => {
    let lastContentChar = -1;
    for (let i = to - 1; i >= from; i--) {
      const c = doc.sliceString(i, i + 1);
      if (c !== " " && c !== "\t" && c !== "\n" && c !== "\r") {
        lastContentChar = i;
        break;
      }
    }
    if (lastContentChar < 0) return from;
    for (let i = lastContentChar + 1; i < to; i++) {
      if (doc.sliceString(i, i + 1) === "\n") {
        return i;
      }
    }
    return to;
  };

  const isLuauFlowBlockContainer = (name: string) =>
    /^LuauSparkdown[A-Za-z]*(Block|Clause|Loop)$/.test(name);

  const opensOwnLine = (nodeRef: SyntaxNodeRef) =>
    doc.lineAt(nodeRef.from).to < blockEnd(nodeRef);

  const tree = treeOverride ?? syntaxTree(state);

  const isBlankLine = blankLineTest(tree);

  const { blankPositions, printed, actionStarts, inserts, rows, printedLines, ranges, scenes, wrapStarts, names, titleRows } =
    cachedPageLayout(tree, doc, config, scenesBefore);

  const nameIn = (from: number, to: number) => names.find((name) => name.at >= from && name.at < to);

  const nameSpec = (name: PrintedName, from: number, to: number, pageBreak: boolean): NameSpec => ({
    type: "name",
    from,
    to,
    name: name.pieces.map((piece) => piece.text).join(""),
    style: `${printedNameStyle(config, name, name.level)}${printedStyle(name.pieces[0]?.style ?? { text: "" }).style}`,
    pageBreak,
    rows: Math.max(name.pieces.length, 1),
    row,
  });

  const exportedLinesFrom = (from: number, to: number) => {
    let low = 0;
    let high = printedLines.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (printedLines[middle]!.at < from) low = middle + 1;
      else high = middle;
    }
    const found = printedLines[low];
    return found && found.at < to ? found.lines : undefined;
  };

  const printedBefore = (from: number, to: number) => {
    let low = 0;
    let high = printed.length / 2;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (printed[middle * 2 + 1]! <= from) low = middle + 1;
      else high = middle;
    }
    return low * 2 < printed.length && printed[low * 2]! < to;
  };

  const actionStartSet = new Set(actionStarts);
  const drawnPositions = [...ranges.map((range) => range.from), ...inserts.map((insert) => insert.at)].sort((a, b) => a - b);
  const drawnIn = (from: number, to: number) => {
    let low = 0;
    let high = drawnPositions.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (drawnPositions[middle]! < from) low = middle + 1;
      else high = middle;
    }
    return low < drawnPositions.length && drawnPositions[low]! < to;
  };
  const rowLine = (row: PageRow) => doc.lineAt(Math.min(row.at, doc.length));
  const sharesLine = (row: PageRow) => {
    const line = rowLine(row);
    return row.side === "above" ? drawnIn(line.from, row.at) : drawnIn(row.at, line.to + 1);
  };
  const hangsByLine = new Map<number, { width: number; anchors: Map<number, number> }>();
  for (const insert of inserts) {
    if (!insert.style.hang) continue;
    const number = doc.lineAt(insert.at).number;
    const entry = hangsByLine.get(number) ?? { width: insert.style.hang, anchors: new Map<number, number>() };
    if (entry.width !== insert.style.hang) entry.width = 0;
    entry.anchors.set(insert.at, insert.style.hang);
    hangsByLine.set(number, entry);
  }
  const hangingLines = new Map<number, number>();
  const mixedLines = new Map<number, Map<number, number>>();
  for (const [number, { width, anchors }] of hangsByLine) {
    if (width > 0) hangingLines.set(number, width);
    else mixedLines.set(number, anchors);
  }
  const mixedHangAt = (position: number) =>
    mixedLines.get(doc.lineAt(Math.min(position, doc.length)).number)?.get(position);
  const isMixedLine = (position: number) => mixedLines.has(doc.lineAt(Math.min(position, doc.length)).number);
  const hangOf = (position: number) => hangingLines.get(doc.lineAt(Math.min(position, doc.length)).number);
  const firstDrawnFrom = (position: number) => {
    let low = 0;
    let high = drawnPositions.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (drawnPositions[middle]! < position) low = middle + 1;
      else high = middle;
    }
    return drawnPositions[low];
  };
  const unhungStarts = new Set<number>();
  const inlineRowsByLine = new Map<number, number[]>();
  for (const row of rows) {
    const number = rowLine(row).number;
    if (!hangsByLine.has(number) || !sharesLine(row)) continue;
    const found = inlineRowsByLine.get(number);
    if (found) found.push(row.at);
    else inlineRowsByLine.set(number, [row.at]);
  }
  const lineRows = (number: number, anchors: Map<number, number>) => {
    const line = doc.line(number);
    const first = firstDrawnFrom(line.from);
    const starts = actionStarts.filter((start) => start > line.from && start <= line.to);
    const rowStarts = [...new Set([...(first !== undefined && first <= line.to ? [first] : []), ...starts])];
    const inlineRows = inlineRowsByLine.get(number) ?? [];
    const boundaries = [...new Set([...anchors.keys(), ...rowStarts, ...inlineRows])].sort((a, b) => a - b);
    const endOf = (start: number) => boundaries.find((boundary) => boundary > start) ?? line.to;
    return { line, rowStarts, endOf };
  };
  const inView = (position: number) => position >= from && (to === undefined || position <= to);
  for (const [number, width] of hangingLines) {
    const anchors = hangsByLine.get(number)!.anchors;
    const { line, rowStarts, endOf } = lineRows(number, anchors);
    if (inView(line.from)) {
      decorations.push(Decoration.line({ attributes: { style: hangingLineStyle(width) }, hanging: true }).range(line.from));
    }
    for (const start of rowStarts) {
      const end = endOf(start);
      if (anchors.has(start) || !inView(start) || end <= start) continue;
      unhungStarts.add(start);
      decorations.push(
        Decoration.mark({ attributes: { style: `display: block; margin-left: -${width}ch;` } }).range(start, end),
      );
    }
  }
  for (const [number, anchors] of mixedLines) {
    const { rowStarts, endOf } = lineRows(number, anchors);
    for (const start of new Set([...anchors.keys(), ...rowStarts])) {
      const end = endOf(start);
      if (!inView(start) || end <= start) continue;
      const hang = anchors.get(start);
      unhungStarts.add(start);
      decorations.push(
        Decoration.mark({
          attributes: { style: hang ? `display: block; padding-left: ${hang}ch;` : "display: block;" },
          inclusiveStart: true,
        }).range(start, end),
      );
    }
  }

  for (const start of actionStarts) {
    if (unhungStarts.has(start)) continue;
    if (start >= from && (to === undefined || start <= to) && printedBefore(doc.lineAt(start).from, start)) {
      decorations.push(Decoration.widget({ widget: new LineBreakWidget(countsBreaks), side: 1 }).range(start));
    }
  }

  for (const start of wrapStarts) {
    if (inView(start.at)) {
      decorations.push(Decoration.widget({ widget: new LineBreakWidget(countsBreaks), side: start.inserted ? 1 : 2 }).range(start.at));
    }
    if (start.trailing !== undefined && inView(start.trailing)) {
      decorations.push(Decoration.mark({ attributes: { style: TRAILING_SPACE_STYLE } }).range(start.trailing, start.trailing + 1));
    }
  }

  const rowGroups = new Map<string, number>();
  const rowGroupOf = (row: PageRow) => `${row.side}:${rowLine(row).number}`;
  for (const row of rows) {
    if (!sharesLine(row)) rowGroups.set(rowGroupOf(row), (rowGroups.get(rowGroupOf(row)) ?? 0) + 1);
  }
  const rowsPlaced = new Map<string, number>();
  const rowsBelow: Range<Decoration>[] = [];
  for (const row of rows) {
    const inline = sharesLine(row);
    const group = rowGroupOf(row);
    const index = inline ? 0 : (rowsPlaced.get(group) ?? 0);
    if (!inline) rowsPlaced.set(group, index + 1);
    if (row.at < from || (to !== undefined && row.at > to)) continue;
    const pieces = row.pieces.map((piece, index) =>
      row.name
        ? {
            text: piece.text,
            style: `${index === 0 ? `display: inline-block; ${printedNameStyle(config, row.name, row.name.level)}` : ""}${printedStyle(piece.style).style}`,
            source: false,
            name: true,
          }
        : { text: piece.text, ...printedStyle(piece.style) },
    );
    const above = row.side === "above";
    if (inline) {
      const mixed = isMixedLine(row.at);
      const pull = mixed ? (above ? mixedHangAt(row.at) : undefined) : hangOf(row.at);
      const pulled = pull
        ? pieces.map((piece, index) => (index === 0 ? { ...piece, style: `${piece.style}${hangingMarkStyle(pull)}` } : piece))
        : pieces;
      const widget = new InsertedRowWidget(
        pulled,
        mixed
          ? { before: false, after: false, block: true, counted: countsBreaks }
          : { before: !above || !actionStartSet.has(row.at), after: above, counted: countsBreaks },
      );
      (above ? decorations : rowsBelow).push(
        Decoration.widget({ widget, side: 1, printedRow: { pieces: pulled, padding: pull ?? 0, below: !above } }).range(row.at),
      );
      continue;
    }
    const count = rowGroups.get(group)!;
    const line = rowLine(row);
    const widget = new InsertedRowWidget(pieces);
    (above ? decorations : rowsBelow).push(
      above
        ? Decoration.widget({ widget, block: true, side: -(count - index) / (count + 1) }).range(line.from)
        : Decoration.widget({ widget, block: true, side: (index + 1) / (count + 1) }).range(line.to),
    );
  }

  for (const insert of inserts) {
    if (insert.at >= from && (to === undefined || insert.at <= to)) {
      const { style, source } = printedStyle(insert.style);
      const hang = insert.style.hang && (hangOf(insert.at) ?? mixedHangAt(insert.at));
      decorations.push(
        Decoration.widget({
          widget: new InsertedTextWidget(insert.text, `${style}${hang ? hangingMarkStyle(hang) : ""}`, source),
          side: 1,
        }).range(insert.at),
      );
    }
  }
  decorations.push(...rowsBelow);

  let printedIndex = 0;
  const holdsPrintedText = (from: number, to: number) => {
    while (printedIndex < printed.length && printed[printedIndex + 1]! <= from) {
      printedIndex += 2;
    }
    return printedIndex < printed.length && printed[printedIndex]! < to;
  };

  const isUnprinted = (nodeRef: SyntaxNodeRef) => {
    const { from, to } = nodeRef;
    if (inFrontMatter || to <= from || nodeRef.name === "Newline" || holdsPrintedText(from, to)) {
      return false;
    }
    const line = doc.lineAt(from);
    const printable = /\S/.test(doc.sliceString(from, to));
    if (line.to >= to - 1) return printable || /\S/.test(line.text);
    return !nodeRef.node.firstChild && printable;
  };

  const blankLines = new Set(
    [...blankPositions].map((position) => doc.lineAt(Math.min(position, doc.length)).number),
  );

  const handledLines = new Set<number>();

  const blankRow = (line: Line) =>
    line.text.trim()
      ? createDecorations(doc, { type: "collapse", from: line.from, to: line.to, row })
      : createDecorations(doc, {
          type: "collapse",
          from: line.from,
          to: line.to,
          separator: true,
          row,
        });

  const hiddenLine = (line: Line, last: Line = line) =>
    Decoration.replace({ widget: new HiddenLineWidget(), block: true }).range(line.from, last.to);

  const printsOnLine = (node: SyntaxNode, line: Line) => {
    if (node.name === "Newline" || node.name === "Whitespace") return false;
    const start = Math.max(node.from, line.from);
    const end = Math.min(blockEnd(node), line.to);
    return printedBefore(start, end) || drawnIn(start, end);
  };

  const functionNameOf = (node: SyntaxNode) => nameIn(node.from, blockEnd(node));

  const lineParts = (line: Line, node: SyntaxNode) => {
    let first = node;
    for (let before = nodeBefore(node); before && before.to > line.from; before = nodeBefore(before)) {
      first = before;
    }
    const parts: SyntaxNode[] = [];
    for (let part: SyntaxNode | null = first; part && part.from < line.to; part = nodeAfter(part)) {
      parts.push(part);
    }
    return parts;
  };

  const splitSharedLine = (line: Line, node: SyntaxNode) => {
    const parts = lineParts(line, node);
    const prints = parts.map((part) => printsOnLine(part, line));
    const isHiddenPart = (part: SyntaxNode, index: number) =>
      !prints[index] && printsAsBlankLine(part);
    const firstText = prints.indexOf(true);
    const hiddenParts = parts.filter(isHiddenPart);
    if (firstText < 0 && hiddenParts.length < 2) return false;
    handledLines.add(line.number);
    if (firstText < 0) {
      decorations.push(hiddenLine(line));
    }
    const textIndex = firstText < 0 ? parts.length : firstText;
    const above: (CollapseWidget | NameWidget)[] = [];
    parts.forEach((part, index) => {
      const hidden = isHiddenPart(part, index);
      if (!hidden && index !== textIndex) return;
      const from = Math.max(part.from, line.from);
      const to = Math.min(blockEnd(part), line.to);
      if (hidden && firstText >= 0 && to > from) {
        decorations.push(Decoration.replace({}).range(from, to));
      }
      if (part.from < line.from || index > textIndex) return;
      if (blankPositions.has(part.from)) {
        above.push(new CollapseWidget({ type: "collapse", from: part.from, to: part.from, row }));
      }
      const name = hidden ? functionNameOf(part) : undefined;
      if (name) {
        above.push(new NameWidget(nameSpec(name, part.from, part.from, false)));
      }
    });
    above.forEach((widget, index) => {
      decorations.push(
        Decoration.widget({ widget, block: true, side: index - above.length }).range(line.from),
      );
    });
    return true;
  };

  const hideLines = (
    fromPosition: number,
    toPosition: number,
    name?: PrintedName,
    node?: SyntaxNode,
  ) => {
    const first = doc.lineAt(fromPosition).number;
    const last = doc.lineAt(toPosition).number;
    for (let number = first; number <= last; number++) {
      if (handledLines.has(number)) continue;
      const line = doc.line(number);
      if (node && (number === first || number === last) && splitSharedLine(line, node)) {
        continue;
      }
      handledLines.add(number);
      if (number === first && name) {
        if (blankLines.has(number)) {
          decorations.push(
            Decoration.widget({
              widget: new CollapseWidget({ type: "collapse", from: line.from, to: line.from, row }),
              block: true,
              side: -1,
            }).range(line.from),
          );
        }
        decorations.push(...createDecorations(doc, nameSpec(name, line.from, line.to, false)));
      } else if (blankLines.has(number)) {
        decorations.push(...blankRow(line));
      } else {
        decorations.push(hiddenLine(line));
      }
    }
  };

  const hideInlineRange = (nodeRef: SyntaxNodeRef) => {
    const from = nodeRef.from;
    const to = nodeRef.to;
    if (nodeRef.to > nodeRef.from) {
      decorations.push(
        ...createDecorations(doc, {
          type: "replace",
          from,
          to,
        }),
      );
    }
  };

  const isWhitespaceOnly = (start: number, end: number): boolean => {
    if (end <= start) return true;
    const slice = doc.sliceString(start, end);
    for (let i = 0; i < slice.length; i++) {
      const c = slice.charCodeAt(i);
      if (c !== 0x20 && c !== 0x09) return false;
    }
    return true;
  };

  const isLeadingIndent = (
    nodeName: SparkdownNodeName,
    nodeFrom: number,
    nodeTo: number,
  ): boolean => {
    if (nodeName !== "OptionalWhitespace") return false;
    if (nodeTo <= nodeFrom) return false;
    return doc.lineAt(nodeFrom).from === nodeFrom;
  };

  let lineStart = from;
  const processNewline = (newlineFrom: number, newlineTo: number) => {
    if (isWhitespaceOnly(lineStart, newlineFrom)) {
      hideLines(lineStart, lineStart);
    }
    lineStart = newlineTo;
  };
  let inDialogue = false;
  let inDualDialogue = false;
  let dialoguePosition = 0;
  let dialogueContent: MarkupContent[] = [];
  let frontMatterPositionContent: Record<string, MarkupContent[]> = {};
  let frontMatterFieldCaptureBlocks: MarkupContent[] = [];
  let frontMatterKeyword = "";
  let inFrontMatter = false;

  tree.iterate({
    from,
    to,
    enter: (nodeRef) => {
      if (isFlowBlockPart(nodeRef)) return true;
      const name = nodeRef.name as SparkdownNodeName;
      const from = nodeRef.from;
      const to = nodeRef.to;
      if (name === "Newline") {
        processNewline(nodeRef.from, nodeRef.to);
      }
      if (name === "FrontMatter") {
        frontMatterPositionContent = {};
        inFrontMatter = true;
      } else if (name === "FrontMatterField") {
        frontMatterFieldCaptureBlocks = [];
        frontMatterKeyword = "";
      } else if (name === "FrontMatterFieldKeyword") {
        const value = doc.sliceString(from, to).trim();
        frontMatterKeyword = value;
        return false;
      } else if (name === "FrontMatterString") {
        const exported = exportedLinesFrom(from, to);
        if (exported) {
          frontMatterFieldCaptureBlocks.push({
            type: frontMatterKeyword.toLowerCase(),
            from,
            to,
            value: printedHtml(exported),
            attributes: {
              style: "min-height: 1em",
            },
          });
        }
        return false;
      } else if (name === "ChoiceCue") {
        return false;
      } else if (name === "BlockDialogue" || name === "InlineDialogue") {
        inDialogue = true;
        dialoguePosition = 0;
        dialogueContent = [];
      } else if (name === "DialogueCharacter") {
        const exported = exportedLinesFrom(from, to);
        if (exported) {
          dialogueContent.push({
            type: "character",
            from,
            to,
            value: printedHtml(exported),
            attributes: {
              style: getDialogueLineStyle(config, "character"),
            },
          });
        }
        const side = declarationName(nodeRef, "DialogueCharacterPositionContent");
        const variant = cueVariant(side);
        dialoguePosition = variant === "left" ? 1 : variant === "right" ? 2 : 0;
        inDualDialogue = dialoguePosition > 0;
      } else if (inDialogue && GLUED_ALTERNATOR_BLOCKS.has(name)) {
        const exported = exportedLinesFrom(from, to);
        const last = dialogueContent.at(-1);
        if (exported) {
          dialogueContent.push({
            type: "dialogue",
            from,
            to,
            value: printedHtml(exported),
            attributes: { style: getDialogueLineStyle(config, "dialogue") },
          });
        } else if (last?.type === "dialogue") {
          last.to = to;
        }
      } else if (isLineWords(nodeRef)) {
        if (inDialogue) {
          if (isStandaloneBareParenthetical(nodeRef.node)) {
            const exported = exportedLinesFrom(from, to);
            if (exported) {
              dialogueContent.push({
                type: "parenthetical",
                from,
                to,
                value: printedHtml(exported),
                attributes: {
                  style: getDialogueLineStyle(config, "parenthetical"),
                },
              });
            }
          } else {
            const start = printedLineStart(nodeRef.node);
            const exported = exportedLinesFrom(start, to);
            const last = dialogueContent.at(-1);
            if (exported) {
              dialogueContent.push({
                type: "dialogue",
                from: start,
                to,
                value: printedHtml(exported),
                attributes: { style: getDialogueLineStyle(config, "dialogue") },
              });
            } else if (holdsPrintedText(from, to) && last?.type === "dialogue") {
              last.to = to;
            } else {
              dialogueContent.push({
                type: "dialogue",
                from,
                to,
                value: "",
                attributes: { style: "display: none;" },
              });
            }
          }
        }
      } else if (name === "Scene") {
        const sceneName = nameIn(from, to);
        decorations.push(
          ...createDecorations(
            doc,
            sceneName ? nameSpec(sceneName, from, to, true) : { type: "page_break", from, to, row },
          ),
        );
        return false;
      } else if (
        name === "Branch" &&
        isStatement(nodeRef.node) &&
        nameIn(from, blockEnd(nodeRef))
      ) {
        decorations.push(
          ...createDecorations(doc, nameSpec(nameIn(from, blockEnd(nodeRef))!, from, blockEnd(nodeRef), false)),
        );
        handledLines.add(doc.lineAt(from).number);
        lineStart = nodeRef.to;
        return false;
      } else if (isLeadingIndent(name, from, to)) {
        const indentLine = doc.lineAt(from);
        if (indentLine.from === from && /^[ \t]*$/.test(indentLine.text)) {
          return false;
        }
        hideInlineRange(nodeRef);
        return false;
      } else if (
        isBlankLine(nodeRef) &&
        isLuauFlowBlockContainer(name) &&
        opensOwnLine(nodeRef)
      ) {
        hideLines(from, from);
        return true;
      } else if (isBlankLine(nodeRef) && holdsPrintedText(from, to)) {
        const line = doc.lineAt(from);
        if (handledLines.has(line.number)) return true;
        if (lineParts(line, nodeRef.node).length > 1 && splitSharedLine(line, nodeRef.node)) return true;
        if (blankLines.has(line.number)) {
          decorations.push(
            Decoration.widget({
              widget: new CollapseWidget({ type: "collapse", from: line.from, to: line.from, row }),
              block: true,
              side: -1,
            }).range(line.from),
          );
        }
        handledLines.add(line.number);
        return true;
      } else if (isBlankLine(nodeRef)) {
        hideLines(from, blockEnd(nodeRef), functionNameOf(nodeRef.node), nodeRef.node);
        lineStart = nodeRef.to;
        return false;
      } else if (name === "BlockWrite" || name === "InlineWrite") {
        hideLines(from, blockEnd(nodeRef));
        lineStart = nodeRef.to;
        return false;
      } else if (isUnprinted(nodeRef)) {
        const line = doc.lineAt(from);
        const end = to === line.to + 1 ? line.to : to;
        if (
          end <= line.to &&
          end > from &&
          !blankLines.has(line.number) &&
          !/\S/.test(line.text.slice(0, from - line.from)) &&
          !/\S/.test(line.text.slice(end - line.from))
        ) {
          decorations.push(hiddenLine(line));
        } else if (end > from) {
          decorations.push(Decoration.replace({}).range(from, end));
        }
        return false;
      }
      return true;
    },
    leave: (nodeRef) => {
      const name = nodeRef.name as SparkdownNodeName;
      const from = nodeRef.from;
      const to = nodeRef.to;
      if (name === "FrontMatter") {
        inFrontMatter = false;
        if (config?.screenplay_print_title_page === false) {
          hideLines(from, blockEnd(nodeRef));
          lineStart = nodeRef.to;
          return;
        }
        decorations.push(
          ...createDecorations(doc, {
            type: "reveal",
            from,
            to,
          }),
        );
        decorations.push(
          ...createDecorations(doc, {
            type: "title_page",
            from,
            to,
            ...frontMatterPositionContent,
            page: printedTitlePage(config, titleRows),
          }),
        );
      } else if (name === "FrontMatterField") {
        if (frontMatterFieldCaptureBlocks.length > 0) {
          frontMatterFieldCaptureBlocks.push({ type: "blank", from: to, to, value: "<br>" });
        }
        const position =
          PAGE_POSITIONS[
            ("meta:" +
              frontMatterKeyword.toLowerCase()) as keyof typeof PAGE_POSITIONS
          ];
        if (position) {
          frontMatterPositionContent[position] ??= [];
          frontMatterPositionContent[position]!.push(
            ...frontMatterFieldCaptureBlocks,
          );
        }
      } else if (name === "Choice") {
        const { number: first } = doc.lineAt(from);
        const last = doc.lineAt(Math.max(from, to - 1)).number;
        const decoration = Decoration.line({
          class: picks?.has(first - 1) ? "sp-option sp-chosen" : "sp-option",
        });
        for (let number = first; number <= last; number++) {
          const line = doc.line(number);
          if (line.text.trim()) decorations.push(decoration.range(line.from));
        }
      } else if (name === "BlockDialogue" || name === "InlineDialogue") {
        if (inDualDialogue) {
          const isOdd = dialoguePosition % 2 !== 0;
          if (isOdd) {
            const contentEnd = findBlockContentEnd(from, to);
            const spec: DialogueSpec = {
              type: "dialogue",
              row,
              from,
              to: contentEnd,
              blocks: [
                dialogueContent.map((c) => {
                  c.attributes = {
                    style: getDialogueLineStyle(config, c.type, "l"),
                  };
                  return c;
                }),
              ],
              grid: true,
            };
            decorations.push(...createDecorations(doc, spec));
            prevDialogueSpec = spec;
          } else if (prevDialogueSpec && prevDialogueSpec.blocks) {
            const contentEnd = findBlockContentEnd(from, to);
            prevDialogueSpec.grid = true;
            prevDialogueSpec.to = contentEnd;
            prevDialogueSpec.blocks.push(dialogueContent);
            prevDialogueSpec.blocks.forEach((blocks, index) => {
              blocks.forEach((block) => {
                block.attributes = {
                  style: getDialogueLineStyle(config, block.type, index === 0 ? "l" : "r"),
                };
              });
            });
            const first = doc.lineAt(from);
            const last = doc.lineAt(contentEnd);
            if (!/\S/.test(first.text.slice(0, from - first.from)) && last.to === contentEnd) {
              decorations.push(hiddenLine(first, last));
            } else {
              decorations.push(
                ...createDecorations(doc, {
                  type: "reveal",
                  from,
                  to: contentEnd,
                }),
                ...createDecorations(doc, {
                  type: "replace",
                  from,
                  to: contentEnd,
                }),
              );
            }
          }
        } else {
          const spec: DialogueSpec = {
            type: "dialogue",
            row,
            from,
            to,
            blocks: [dialogueContent],
            grid: name === "InlineDialogue",
          };
          decorations.push(...createDecorations(doc, spec));
          prevDialogueSpec = spec;
          dialoguePosition = 0;
        }
        inDialogue = false;
        inDualDialogue = false;
      }
    },
  });

  const inRange = (position: number) => position >= from && (to === undefined || position <= to);

  for (const scene of scenes) {
    if (inRange(scene.at)) {
      decorations.push(
        Decoration.line({
          class: scene.bold ? "sp-heading sp-scene-bold" : "sp-heading",
          attributes: { "data-scene-number": String(scene.scene) },
        }).range(doc.lineAt(scene.at).from),
      );
    }
  }

  const hideUnprinted = (start: number, end: number) => {
    if (end > start) decorations.push(Decoration.replace({}).range(start, end));
  };
  let printedLine: Line | undefined;
  let printedUpTo = 0;
  const insertAligns = new Map<number, string>();
  for (const insert of inserts) {
    if (!insertAligns.has(insert.at)) insertAligns.set(insert.at, insert.style.align ?? "");
  }
  let align = "";
  let alignFrom = 0;
  let alignTo = 0;
  const closeAlign = () => {
    if (align) {
      decorations.push(
        Decoration.mark({
          attributes: { style: alignedStyle(align) },
          inclusiveStart: insertAligns.get(alignFrom) === align,
        }).range(alignFrom, alignTo),
      );
    }
    align = "";
  };
  for (const run of ranges) {
    if (!inRange(run.from)) continue;
    if (!printedLine || run.from > printedLine.to) {
      closeAlign();
      if (printedLine) hideUnprinted(printedUpTo, printedLine.to);
      printedLine = doc.lineAt(run.from);
      printedUpTo = printedLine.from;
      decorations.push(...createRevealDecorations(doc, printedLine.from));
    }
    hideUnprinted(printedUpTo, run.from);
    printedUpTo = Math.max(printedUpTo, run.to);
    const runAlign = run.style.align ?? "";
    if (runAlign !== align) {
      closeAlign();
      align = runAlign;
      alignFrom = run.from;
      alignTo = run.to;
    }
    alignTo = Math.max(alignTo, run.to);
    const { source, style } = printedStyle(run.style);
    if (run.text !== undefined) {
      decorations.push(
        Decoration.replace({ widget: new InsertedTextWidget(run.text, style, source) }).range(run.from, run.to),
      );
    } else if (source || style) {
      decorations.push(
        Decoration.mark({
          class: source ? "sp-source" : undefined,
          attributes: style ? { style } : undefined,
        }).range(run.from, run.to),
      );
    }
  }
  closeAlign();
  if (printedLine) hideUnprinted(printedUpTo, printedLine.to);

  return splitHiddenAtBlocks(decorations);
};

const isHiddenText = (range: Range<Decoration>) =>
  range.value.point && !range.value.spec.block && !range.value.spec.widget && range.to > range.from;

const splitHiddenAtBlocks = (decorations: Range<Decoration>[]): Range<Decoration>[] => {
  const blockStarts = decorations
    .filter((range) => range.value.spec.block)
    .map((range) => range.from)
    .sort((a, b) => a - b);
  if (blockStarts.length === 0) return decorations;
  const firstStartAfter = (pos: number) => {
    let low = 0;
    let high = blockStarts.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (blockStarts[mid]! <= pos) low = mid + 1;
      else high = mid;
    }
    return blockStarts[low];
  };
  return decorations.flatMap((range) => {
    if (!isHiddenText(range)) return [range];
    const pieces: Range<Decoration>[] = [];
    let from = range.from;
    for (let start = firstStartAfter(from); start !== undefined && start < range.to; start = firstStartAfter(start)) {
      pieces.push(range.value.range(from, start));
      from = start;
    }
    if (pieces.length === 0) return [range];
    pieces.push(range.value.range(from, range.to));
    return pieces;
  });
};

const LINE_GAP_LENGTH = 4000;

const LINE_GAP_POINT_SIZE = 20;

export const wholeParagraphLength = Facet.define<number, number>({
  combine: (values) => Math.min(values.at(-1) ?? LINE_GAP_LENGTH, LINE_GAP_LENGTH),
});

interface TextLine {
  from: number;
  to: number;
}

const joinedNewlines = (doc: Text, set: DecorationSet) => {
  const joins = new Set<number>();
  for (const iter = set.iter(); iter.value; iter.next()) {
    if (!iter.value.point || iter.value.spec.block || iter.to <= iter.from) continue;
    for (let line = doc.lineAt(iter.from); line.to < iter.to; line = doc.line(line.number + 1)) joins.add(line.to);
  }
  return joins;
};

const textLineAround = (doc: Text, joins: ReadonlySet<number>, position: number): TextLine => {
  let first = doc.lineAt(position);
  while (first.number > 1 && joins.has(first.from - 1)) first = doc.line(first.number - 1);
  let last = doc.lineAt(position);
  while (last.number < doc.lines && joins.has(last.to)) last = doc.line(last.number + 1);
  return { from: first.from, to: last.to };
};

const longTextLines = (doc: Text, set: DecorationSet, length: number, joins = joinedNewlines(doc, set)): TextLine[] => {
  if (doc.length < length) return [];
  const found: TextLine[] = [];
  for (let number = 1; number <= doc.lines; ) {
    const first = doc.line(number);
    let last = first;
    while (last.number < doc.lines && joins.has(last.to)) last = doc.line(last.number + 1);
    number = last.number + 1;
    if (last.to - first.from < length) continue;
    let hidden = 0;
    RangeSet.spans(
      [set],
      first.from,
      last.to,
      {
        span() {},
        point(from, to) {
          hidden += to - from;
        },
      },
      LINE_GAP_POINT_SIZE,
    );
    if (last.to - first.from - hidden >= length) found.push({ from: first.from, to: last.to });
  }
  return found;
};

const LINE_SIDE = Decoration.line({}).startSide;

const isLineDecoration = (range: Range<Decoration>) => range.value.startSide === LINE_SIDE;

const lineAttributes = (ranges: readonly Range<Decoration>[], at: number) => {
  const classes: string[] = [];
  const styles: string[] = [];
  const attributes: Record<string, string> = {};
  for (const range of ranges) {
    if (range.from !== at || !isLineDecoration(range) || range.value.spec.hanging) continue;
    const spec = range.value.spec as { class?: string; attributes?: Record<string, string> };
    if (spec.class) classes.push(spec.class);
    for (const [name, value] of Object.entries(spec.attributes ?? {})) {
      if (name === "class") classes.push(value);
      else if (name === "style") styles.push(value);
      else attributes[name] = value;
    }
  }
  if (classes.length > 0) attributes["class"] = classes.join(" ");
  if (styles.length > 0) attributes["style"] = styles.join(";");
  return attributes;
};

const withoutTrailingSpaces = (line: FormattedText[]) => {
  const result: FormattedText[] = [];
  for (const piece of line) {
    const previous = result.at(-1);
    const last = previous ? previous.text.length - 1 : -1;
    if (piece.text === "\n" && previous && /\s/.test(previous.text[last] ?? "") && (previous.at?.[last] ?? -1) >= 0) {
      result[result.length - 1] = { ...previous, text: previous.text.slice(0, last), at: previous.at?.slice(0, last) };
    }
    result.push(piece);
  }
  return result;
};

interface PrintedRowSpec {
  pieces: InsertedRowPiece[];
  padding: number;
  below: boolean;
}

const insertedRowHtml = ({ pieces, padding }: PrintedRowSpec) => {
  const spans = pieces
    .map(
      (piece) =>
        `<span class="sp-inserted${piece.source ? " sp-source" : ""}${piece.name ? " sp-name" : ""}"${piece.style ? ` style="${piece.style}"` : ""}>${escapeHtml(piece.text)}</span>`,
    )
    .join("");
  const style = padding ? ` style="${hangingLineStyle(padding)}"` : "";
  return `<div class="sp-inserted-row"${style}>${spans || "<br>"}</div>`;
};

const insertedRows = (pieces: readonly InsertedRowPiece[]) =>
  pieces.reduce((rows, piece) => rows + piece.text.split("\n").length - 1, 1);

const staysOutside = (range: Range<Decoration>, from: number, to: number) =>
  range.from === range.to &&
  ((range.from === from && range.value.startSide < 0) || (range.from === to && range.value.startSide > 0));

const printedBlock = (
  state: EditorState,
  ranges: readonly Range<Decoration>[],
  joins: ReadonlySet<number>,
  line: TextLine,
): Range<Decoration> | undefined => {
  const doc = state.doc;
  const { printed, printedLines } = cachedPageLayout(
    syntaxTree(state),
    doc,
    state.field(screenplayConfigField, false),
    state.field(screenplayScenesBeforeField, false) ?? 0,
  );
  let { from, to } = line;
  for (let grown = true; grown; ) {
    grown = false;
    for (let index = 0; index < printed.length; index += 2) {
      const start = printed[index]!;
      const end = printed[index + 1]!;
      if (start >= to || end <= from) continue;
      if (start < from) {
        from = textLineAround(doc, joins, Math.min(start, from - 1)).from;
        grown = true;
      }
      if (end > to) {
        to = textLineAround(doc, joins, Math.min(Math.max(end - 1, to + 1), doc.length)).to;
        grown = true;
      }
    }
  }
  const parts: { at: number; order: number; part: PrintedPart }[] = [];
  const drawnByWidgets: Range<Decoration>[] = [];
  for (const range of ranges) {
    if (range.to < from || range.from > to) continue;
    const { spec, point } = range.value;
    const widget = spec.widget as WidgetType | undefined;
    if (spec.block) {
      if (staysOutside(range, from, to)) continue;
      if (range.from < from || range.to > to || !widget) return undefined;
      if (range.to > range.from) drawnByWidgets.push(range);
      parts.push({
        at: range.from,
        order: range.from === range.to && range.value.startSide > 0 ? 2 : 0,
        part: { widget, rows: widget instanceof InsertedRowWidget ? insertedRows(widget.pieces) : 0 },
      });
      continue;
    }
    if (!point || !widget || isLineDecoration(range)) continue;
    const row = spec.printedRow as PrintedRowSpec | undefined;
    if (row) {
      parts.push({
        at: range.from,
        order: row.below ? 2 : 0,
        part: { html: insertedRowHtml(row), rows: insertedRows(row.pieces) },
      });
    } else if (widget instanceof LineBreakWidget || widget instanceof InsertedTextWidget) {
      continue;
    } else if (range.to > range.from) {
      drawnByWidgets.push(range);
      parts.push({ at: range.from, order: 0, part: { widget, rows: 0 } });
    } else {
      return undefined;
    }
  }
  let paragraphs = 0;
  for (const entry of printedLines) {
    if (entry.at < from || entry.at > to) continue;
    if (drawnByWidgets.some((range) => entry.at >= range.from && entry.at < range.to)) continue;
    const lines = entry.lines.map(withoutTrailingSpaces);
    paragraphs++;
    parts.push({
      at: entry.at,
      order: 1,
      part: { html: printedHtml(lines), rows: lines.reduce((count, printedLine) => count + printedLineRows(printedLine), 0) },
    });
  }
  if (paragraphs === 0) return undefined;
  parts.sort((a, b) => a.at - b.at || a.order - b.order);
  const widget = new PrintedParagraphWidget(
    parts.map(({ part }) => part),
    lineAttributes(ranges, from),
    state.field(screenplayRowField, false) ?? PREVIEW_FONT_SIZE,
  );
  return Decoration.replace({ widget, block: true }).range(from, to);
};

const outside = (range: Range<Decoration>, from: number, to: number): Range<Decoration>[] => {
  if (range.to < from || range.from > to) return [range];
  if (range.value.spec.block && staysOutside(range, from, to)) return [range];
  if (range.from >= from && range.to <= to) return [];
  if (range.value.spec.block) return [range];
  const pieces: Range<Decoration>[] = [];
  if (range.from < from) pieces.push(range.value.range(range.from, from));
  if (range.to > to) pieces.push(range.value.range(to, range.to));
  return pieces;
};

const drawWholeParagraphs = (
  state: EditorState,
  ranges: Range<Decoration>[],
  joins: ReadonlySet<number>,
  lines: readonly TextLine[],
) => {
  const paragraphs: Range<Decoration>[] = [];
  for (const line of lines) {
    const last = paragraphs.at(-1);
    if (last && line.from <= last.to) continue;
    const paragraph = printedBlock(state, ranges, joins, line);
    if (paragraph) paragraphs.push(paragraph);
  }
  if (paragraphs.length === 0) return ranges;
  let drawn = ranges;
  for (const paragraph of paragraphs) {
    drawn = drawn.flatMap((range) => outside(range, paragraph.from, paragraph.to));
  }
  return [...drawn, ...paragraphs];
};

interface ScreenplayDecorations {
  set: DecorationSet;
  wraps: boolean;
}

const decorationSet = (ranges: readonly Range<Decoration>[]) =>
  ranges.length > 0 ? RangeSet.of(ranges, true) : Decoration.none;

const screenplayDecorations = (state: EditorState): ScreenplayDecorations => {
  const length = state.facet(wholeParagraphLength);
  const ranges = decorate(state);
  const plain = decorationSet(ranges);
  const joins = joinedNewlines(state.doc, plain);
  const long = longTextLines(state.doc, plain, length, joins);
  if (long.length === 0) return { set: plain, wraps: false };
  const set = decorationSet(drawWholeParagraphs(state, ranges, joins, long));
  if (longTextLines(state.doc, set, LINE_GAP_LENGTH).length === 0) return { set, wraps: false };
  const unbroken = decorate(state, 0, undefined, undefined, false);
  const unbrokenSet = decorationSet(unbroken);
  const unbrokenJoins = joinedNewlines(state.doc, unbrokenSet);
  return {
    set: decorationSet(
      drawWholeParagraphs(state, unbroken, unbrokenJoins, longTextLines(state.doc, unbrokenSet, length, unbrokenJoins)),
    ),
    wraps: true,
  };
};

const replaceDecorations = StateField.define<ScreenplayDecorations>({
  create: screenplayDecorations,
  update(decorations, transaction) {
    if (!transaction.docChanged) {
      const { startState, state } = transaction;
      const unchanged =
        syntaxTree(startState) === syntaxTree(state) &&
        startState.field(screenplayConfigField, false) ===
          state.field(screenplayConfigField, false) &&
        startState.field(screenplayPicksField, false) ===
          state.field(screenplayPicksField, false) &&
        startState.field(screenplayRowField, false) ===
          state.field(screenplayRowField, false) &&
        startState.field(screenplayScenesBeforeField, false) ===
          state.field(screenplayScenesBeforeField, false) &&
        startState.facet(wholeParagraphLength) === state.facet(wholeParagraphLength);
      if (unchanged) return decorations;
    }
    return screenplayDecorations(transaction.state);
  },
  provide(field) {
    return [
      EditorView.decorations.from(field, (decorations) => decorations.set),
      EditorView.contentAttributes.compute([field], (state): Record<string, string> =>
        state.field(field).wraps ? { class: "cm-lineWrapping" } : {},
      ),
    ];
  },
});

const screenplayFormatting = (): Extension => {
  return [
    LANGUAGE_SUPPORT,
    replaceDecorations,
  ];
};

export default screenplayFormatting;
