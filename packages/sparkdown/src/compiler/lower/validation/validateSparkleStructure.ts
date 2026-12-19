import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../../runtime/Error";
import { findChildByName } from "../../syntax/cstTraversal";
import { directiveValueKind } from "../../syntax/directives";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import { ConfigVariable } from "../define/defineScalars";
import {
  blockIsClosed,
  blockOpenBrace,
  type SourceSpan,
  type StructSource,
} from "../define/structSource";
import { sparkleBlockHasElement } from "../sparkle/sparkleBlockEntries";
import { joinSparkleContinuations } from "../sparkle/sparkleContinuations";
import { lineTextSpan, makeSource } from "./validateDefineStructure";

export const UNCLOSED_SPARKLE_BLOCK =
  "This block is missing its closing `}`. Without it, every line up to the next line that starts with `end`, `else`, `elseif` or `case`, the next `scene` or `branch`, or the end of the file is read as part of this block.";

export const STRAY_SPARKLE_CONTINUATION =
  "There is no element for this line to continue. A line that starts with `.`, `#`, `@` or a quote adds to the element just before it, and an `if`, `for` or `match` block, or the element's `{ … }` block ends that element.";

const CONTROLS: Readonly<Record<string, string>> = {
  LuauSparkleBlockIf: "`if` block",
  LuauSparkleBlockFor: "`for` loop",
  LuauSparkleBlockMatch: "`match` block",
};

function missingEndMessage(label: string): string {
  return `This ${label} is missing its closing \`end\` keyword. Without it, the lines below it are read as part of this ${label}, up to the \`}\` of the block around it, the next \`scene\` or \`branch\`, or the end of the file.`;
}

function controlEnd(node: SyntaxNode): SyntaxNode | null {
  switch (node.name) {
    case "LuauSparkleBlockIf":
      return findChildByName(node, "LuauSparkleBlockIf_end");
    case "LuauSparkleBlockFor":
      return findChildByName(node, "LuauSparkleBlockFor_end");
    case "LuauSparkleBlockMatch":
      return findChildByName(node, "LuauSparkleBlockMatch_end");
    default:
      return null;
  }
}

export function validateSparkleBlocks(
  contentNode: SyntaxNode | null,
  ctx: LowerContext,
): InkDiagnostic[] {
  const diagnostics: InkDiagnostic[] = [];
  if (!contentNode) return diagnostics;
  const report = (message: string, from: number, to: number) => {
    diagnostics.push({
      message,
      severity: ErrorType.Error,
      source: makeSource(from, to, ctx),
    });
  };
  const joins = joinSparkleContinuations(contentNode);
  for (const stray of joins.stray) {
    const line = lineTextSpan(stray.from, stray.to, ctx);
    if (line) report(STRAY_SPARKLE_CONTINUATION, line.from, line.to);
  }
  const walk = (node: SyntaxNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "LuauSparkleElementBlock") {
        const open = blockOpenBrace(child);
        const from = open?.from ?? child.from;
        const to = open?.to ?? child.from + 1;
        if (!sparkleBlockHasElement(child) && !joins.joined.has(child.from)) {
          report("Invalid syntax", from, to);
        } else if (!blockIsClosed(child)) {
          report(UNCLOSED_SPARKLE_BLOCK, from, to);
        }
      } else {
        const label = CONTROLS[child.name];
        const end = label ? controlEnd(child) : null;
        if (label && (!end || !getDescendent("LuauEndKeyword", end))) {
          const line = lineTextSpan(child.from, child.to, ctx);
          if (line) report(missingEndMessage(label), line.from, line.to);
        }
      }
      walk(child);
    }
  };
  walk(contentNode);
  return diagnostics;
}

const FRAMING_FIELDS: ReadonlySet<string> = new Set(["x", "y", "zoom"]);

// value-level: the shape of one framing field's already-read value
const PERCENTAGE = /^-?(?:\d+(?:[.]\d*)?|[.]\d+)%$/;

export function validateFramingBody(
  body: Record<string, unknown>,
  source: StructSource | undefined,
  fallback: SourceSpan,
  ctx: LowerContext,
): InkDiagnostic[] {
  const diagnostics: InkDiagnostic[] = [];
  const report = (message: string, span: SourceSpan | undefined) => {
    const at = span ?? fallback;
    diagnostics.push({
      message,
      severity: ErrorType.Error,
      source: makeSource(at.from, at.to, ctx),
    });
  };
  for (const [key, value] of Object.entries(body)) {
    if (!FRAMING_FIELDS.has(key)) {
      report(
        `\`${key}\` is not a framing field. A framing sets \`x\`, \`y\` and \`zoom\`.\n> e.g. \`define framing.sofa { x = "60%", y = "100%", zoom = 1.2 }\``,
        source?.keys.get(key),
      );
    } else if (value instanceof ConfigVariable) {
      continue;
    } else if (key === "zoom") {
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        report(
          "`zoom` should be a number above zero, where `1` is the picture's size on its layer\n> e.g. `zoom = 1.2`",
          source?.values.get(key),
        );
      }
    } else if (
      typeof value !== "string" ||
      // value-level: the already-read value of the `x` or `y` field
      !PERCENTAGE.test(value)
    ) {
      report(
        `\`${key}\` should be a percentage, where \`0%\` sets the picture's ${key === "x" ? "left" : "top"} edge on the layer's and \`100%\` its ${key === "x" ? "right" : "bottom"} edge\n> e.g. \`${key} = "60%"\``,
        source?.values.get(key),
      );
    }
  }
  return diagnostics;
}

export const STREAM_FIELDS: ReadonlySet<string> = new Set([
  "advance",
  "pause",
  "clear",
  "carry",
  "stack",
]);

export const STREAM_ADVANCES: ReadonlySet<string> = new Set(["click", "auto"]);
export const STREAM_CLEARS: ReadonlySet<string> = new Set(["never", "run"]);
export const STREAM_STACKS: ReadonlySet<string> = new Set(["top", "bottom"]);

const isSeconds = (value: number): boolean => Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): boolean =>
  (typeof value === "number" && isSeconds(value)) ||
  (typeof value === "string" &&
    ((value.trim() !== "" && isSeconds(Number(value))) ||
      (directiveValueKind(value) === "time" && Number.parseFloat(value) >= 0)));

const isCount = (value: unknown): boolean =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

export function validateStreamBody(
  body: Record<string, unknown>,
  source: StructSource | undefined,
  fallback: SourceSpan,
  ctx: LowerContext,
): InkDiagnostic[] {
  const diagnostics: InkDiagnostic[] = [];
  const report = (message: string, span: SourceSpan | undefined, severity = ErrorType.Error) => {
    const at = span ?? fallback;
    diagnostics.push({ message, severity, source: makeSource(at.from, at.to, ctx) });
  };
  const valueSpan = (key: string) => source?.values.get(key) ?? source?.keys.get(key);
  for (const [key, value] of Object.entries(body)) {
    if (!STREAM_FIELDS.has(key)) {
      report(
        `\`${key}\` is not a stream setting. A stream sets \`advance\`, \`pause\`, \`clear\`, \`carry\` and \`stack\`.\n> e.g. \`define stream.phone { advance = "auto", pause = "0.6s" }\``,
        source?.keys.get(key),
      );
    } else if (value instanceof ConfigVariable) {
      continue;
    } else if (key === "advance") {
      if (typeof value !== "string" || !STREAM_ADVANCES.has(value)) {
        report(
          "`advance` should be `click`, where each line waits for a click, or `auto`, where each line follows the one before it\n> e.g. `advance = \"auto\"`",
          valueSpan(key),
        );
      }
    } else if (key === "clear") {
      if (typeof value !== "string" || !STREAM_CLEARS.has(value)) {
        report(
          "`clear` should be `never`, where entries stay until `[[clear NAME]]`, or `run`, where the entries of earlier runs leave when a new run starts\n> e.g. `clear = \"run\"`",
          valueSpan(key),
        );
      }
    } else if (key === "stack") {
      if (typeof value !== "string" || !STREAM_STACKS.has(value)) {
        report(
          "`stack` should be `top`, where lines fill the stream from its top, or `bottom`, where each line arrives at the bottom and the entries before it move up\n> e.g. `stack = \"bottom\"`",
          valueSpan(key),
          ErrorType.Warning,
        );
      }
    } else if (key === "carry") {
      if (!isCount(value)) {
        report(
          "`carry` should be a count, how many of the newest entries stay through a clear\n> e.g. `carry = 1`",
          valueSpan(key),
        );
      }
    } else if (!isTime(value)) {
      report(
        "`pause` should be a time, how long after a line finishes typing the next one starts\n> e.g. `pause = \"0.6s\"`, `pause = \"600ms\"`",
        valueSpan(key),
      );
    }
  }
  return diagnostics;
}
