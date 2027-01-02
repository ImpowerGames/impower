import type { StoryCue } from "../../../display/storyParts";
import { ChoiceStartValueRead } from "../../../inkjs/compiler/Parser/ParsedHierarchy/ChoiceStartValue";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NumberExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import {
  LegacyTag,
  Tag,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Tag";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import type { LowerContext } from "../context";
import { stampDebugMetadata } from "../weave/debugMetadata";
import { LeavableTable, optionDivertsIn, type ResumedLine } from "./leavableTable";
import { PartObject, PartsExpression, pieceObjects, valueObjects } from "./partObjects";

export class ContinuationGroup extends Text {
  override get isCompilerNamed(): boolean {
    return true;
  }
}

function cueExpression(cue: StoryCue & { nameObjects?: ParsedObject[] }): ObjectExpression {
  const entries = [
    new ObjectExpressionEntry(
      "name",
      new PartsExpression(cue.nameObjects ? displayText(cue.nameObjects) : pieceObjects(cue.name)),
    ),
  ];
  if (cue.speaker) {
    entries.push(new ObjectExpressionEntry("speaker", new StringExpression([new Text(cue.speaker)])));
  }
  if (cue.parenthetical) {
    entries.push(
      new ObjectExpressionEntry("parenthetical", new PartsExpression(pieceObjects(cue.parenthetical))),
    );
  }
  if (cue.variant) {
    entries.push(new ObjectExpressionEntry("variant", new StringExpression([new Text(cue.variant)])));
  }
  return new ObjectExpression(entries);
}

export function buildDisplayCall(
  target: string | undefined,
  cue: StoryCue | undefined,
  body: ParsedObject[],
  range: { from: number; to: number } | null,
  ctx: LowerContext,
  tags: ParsedObject[][] = [],
  options: {
    pause?: boolean;
    onward?: boolean;
    extend?: boolean;
    glue?: boolean;
    inherit?: boolean;
    repeats?: boolean;
    group?: string;
    open?: boolean;
    continues?: boolean;
    routesIfShown?: boolean;
    resumed?: () => ResumedLine;
  } = {},
): FunctionCall {
  const diverts = optionDivertsIn(body);
  const entries = speakerEntries(target, cue);
  entries.push(
    new ObjectExpressionEntry(
      "text",
      new PartsExpression(displayText(body)),
    ),
  );
  for (const flag of [
    "pause",
    "onward",
    "extend",
    "glue",
    "inherit",
    "repeats",
    "open",
    "continues",
  ] as const) {
    if (options[flag]) entries.push(flagEntry(flag));
  }
  if (options.routesIfShown) entries.push(flagEntry("routes_if_shown"));
  if (options.group != null) {
    entries.push(
      new ObjectExpressionEntry(
        "group",
        new StringExpression([new ContinuationGroup(options.group)]),
      ),
    );
  }
  if (diverts === "none") return finishCall(entries, tags, range, ctx);
  const resumed = diverts === "return" ? (options.resumed?.() ?? { flags: [] }) : null;
  return finishCall(entries, tags, range, ctx, (all) => new LeavableTable(all, resumed));
}

export function speakerEntries(
  target: string | undefined,
  cue: StoryCue | undefined,
): ObjectExpressionEntry[] {
  const entries: ObjectExpressionEntry[] = [];
  if (target) {
    entries.push(
      new ObjectExpressionEntry(
        "target",
        new StringExpression([new Text(target)]),
      ),
    );
  }
  if (cue) {
    entries.push(new ObjectExpressionEntry("cue", cueExpression(cue)));
  }
  return entries;
}

const AUTHORED_ALTERNATORS = new WeakSet<ParsedObject>();

export function authoredAlternator<T extends ParsedObject>(objects: T[]): T[] {
  for (const obj of objects) AUTHORED_ALTERNATORS.add(obj);
  return objects;
}

export function displayText(body: ParsedObject[]): ParsedObject[] {
  return body.flatMap((obj) =>
    AUTHORED_ALTERNATORS.has(obj) ||
    obj instanceof Text ||
    obj instanceof PartObject ||
    obj instanceof Tag ||
    obj instanceof LegacyTag ||
    obj instanceof ChoiceStartValueRead
      ? [obj]
      : valueObjects(obj),
  );
}

export function buildOrderedDisplayCall(
  words: ParsedObject[],
  ctx: LowerContext,
  options: {
    target?: string;
    cue?: StoryCue;
    open?: boolean;
    onward?: boolean;
    routesIfShown?: boolean;
  } = {},
): FunctionCall {
  const parts: Expression[] = [];
  let run: ParsedObject[] = [];
  let tag: ParsedObject[] | null = null;
  for (const obj of words) {
    if (obj instanceof Tag) {
      if (obj.isStart) {
        if (run.length > 0) parts.push(new PartsExpression(run));
        run = [];
        tag = [];
      } else if (tag) {
        parts.push(
          new ObjectExpression([
            new ObjectExpressionEntry("tag", new StringExpression(tag)),
          ]),
        );
        tag = null;
      }
    } else if (tag) {
      tag.push(obj);
    } else {
      run.push(...displayText([obj]));
    }
  }
  if (run.length > 0) parts.push(new PartsExpression(run));
  const entries = [
    ...speakerEntries(options.target, options.cue),
    new ObjectExpressionEntry(
      "parts",
      new ObjectExpression(
        parts.map((part, i) => new ObjectExpressionEntry(i + 1, part)),
      ),
    ),
  ];
  if (options.open) entries.push(flagEntry("open"));
  if (options.onward) entries.push(flagEntry("onward"));
  if (options.routesIfShown) entries.push(flagEntry("routes_if_shown"));
  return finishCall(entries, [], null, ctx);
}

export function buildUnjoinedWarning(
  range: { from: number; to: number },
  ctx: LowerContext,
): FunctionCall {
  const call = new FunctionCall(new Identifier("__unjoined"), []);
  call.shouldPopReturnedValue = true;
  stampDebugMetadata([call], range.from, range.to, ctx);
  return call;
}

export function isDisplayCall(call: ParsedObject): call is FunctionCall {
  return (
    call instanceof FunctionCall &&
    call.name === "display" &&
    call.args[0] instanceof ObjectExpression
  );
}

export function captionDisplayCall(call: FunctionCall): void {
  const table = call.args[0] as ObjectExpression;
  if (
    table.entries.some((entry) => entry.key === "open" || entry.key === "glue")
  ) {
    return;
  }
  table.addEntry(flagEntry("caption"));
}

function flagEntry(flag: string): ObjectExpressionEntry {
  return new ObjectExpressionEntry(flag, new NumberExpression(true, "bool"));
}

export function separateTags(objects: ParsedObject[]): {
  tags: ParsedObject[][];
  rest: ParsedObject[];
} {
  const tags: ParsedObject[][] = [];
  const rest: ParsedObject[] = [];
  let current: ParsedObject[] | null = null;
  for (const obj of objects) {
    if (obj instanceof Tag) {
      if (obj.isStart) {
        current = [];
      } else if (current) {
        tags.push(current);
        current = null;
      }
    } else if (current) {
      current.push(obj);
    } else {
      rest.push(obj);
    }
  }
  return { tags, rest };
}

export function buildLoadCall(
  args: ParsedObject[],
  range: { from: number; to: number } | null,
  ctx: LowerContext,
  tags: ParsedObject[][] = [],
  options: { open?: boolean } = {},
): FunctionCall {
  const entries = [new ObjectExpressionEntry("load", new StringExpression(args))];
  if (options.open) entries.push(flagEntry("open"));
  return finishCall(entries, tags, range, ctx);
}

function finishCall(
  entries: ObjectExpressionEntry[],
  tags: ParsedObject[][],
  range: { from: number; to: number } | null,
  ctx: LowerContext,
  tableOf = (all: ObjectExpressionEntry[]) => new ObjectExpression(all),
): FunctionCall {
  if (tags.length > 0) {
    entries.push(
      new ObjectExpressionEntry(
        "tags",
        new ObjectExpression(
          tags.map(
            (content, i) =>
              new ObjectExpressionEntry(
                i + 1,
                new StringExpression(content),
              ),
          ),
        ),
      ),
    );
  }
  const call = new FunctionCall(new Identifier("display"), [tableOf(entries)]);
  call.shouldPopReturnedValue = true;
  if (range) stampDebugMetadata([call], range.from, range.to, ctx);
  return call;
}
