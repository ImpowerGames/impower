import type { ConfigDefineKind } from "../../syntax/defineSyntax";
import { isKeyframePosition } from "../../syntax/keyframePositions";
import { ErrorType } from "../../types/Error";
import type { LowerContext } from "../context";
import type { InkDiagnostic } from "../types";
import { makeSource } from "../weave/debugMetadata";
import type { ConfigField } from "./configDefineEval";
import { KEYFRAMES_KEY, OFFSET_KEY } from "./structSource";

type NamedField = Extract<ConfigField, { kind: "field" }>;

type KeyframeForm = "position" | "entry";

interface Container {
  key: string;
  keyframe: KeyframeForm | null;
}

const isBlock = (field: NamedField): boolean => field.value.kind === "table";

const isPositionBlock = (field: NamedField, container: Container): boolean =>
  container.key === KEYFRAMES_KEY && isBlock(field) && isKeyframePosition(field.key);

function fieldsWithoutOwnReport(members: readonly ConfigField[], container: Container): NamedField[] {
  if (members.some((member) => member.kind === "item")) return [];
  const named = members.filter((member) => member.kind === "field");
  const positions = named.filter((field) => isPositionBlock(field, container));
  if (positions.length === 0) return named;
  return named.filter(isBlock).length === positions.length ? [] : positions;
}

const isReportedOffset = (
  kind: ConfigDefineKind,
  { keyframe }: Container,
  field: NamedField,
  earlier: NamedField,
): boolean =>
  kind === "morph" &&
  field.key === OFFSET_KEY &&
  (keyframe === "position" || (keyframe === "entry" && (isBlock(field) || isBlock(earlier))));

export function reportRepeatedFields(
  fields: readonly ConfigField[],
  kind: ConfigDefineKind,
  dropped: ReadonlySet<ConfigField> | undefined,
  ctx: LowerContext,
  diagnostics: InkDiagnostic[],
): void {
  const visit = (written: readonly ConfigField[], container: Container) => {
    const members = written.filter((member) => !dropped?.has(member));
    const first = new Map<string, NamedField>();
    for (const field of fieldsWithoutOwnReport(members, container)) {
      const { key, keySpan } = field;
      const earlier = first.get(key);
      if (!earlier) {
        first.set(key, field);
        continue;
      }
      if (isReportedOffset(kind, container, field, earlier)) continue;
      const name = isPositionBlock(field, container) ? `(${key})` : key;
      const advice =
        isBlock(field) && isBlock(earlier)
          ? `Write all of its fields in one \`${name}\` block.`
          : "Write it once.";
      diagnostics.push({
        message: `\`${name}\` is already written in this block. ${advice}`,
        severity: ErrorType.Error,
        source: makeSource(keySpan.from, keySpan.to, ctx),
      });
    }
    for (const member of members) {
      if (member.kind === "pending") continue;
      const { value } = member;
      if (value.kind !== "table" || value.form !== "block") continue;
      if (member.kind === "item") {
        visit(value.fields, { key: "", keyframe: container.key === KEYFRAMES_KEY ? "entry" : null });
      } else {
        const keyframe = isPositionBlock(member, container) ? "position" : null;
        visit(value.fields, { key: member.key, keyframe });
      }
    }
  };
  visit(fields, { key: "", keyframe: null });
}
