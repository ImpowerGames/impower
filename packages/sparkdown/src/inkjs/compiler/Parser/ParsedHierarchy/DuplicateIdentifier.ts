import type { DiagnosticDetail } from "../../../../compiler/types/Error";
import type { ParsedObject } from "./Object";

export type NamedDeclaration = Pick<
  ParsedObject,
  "authoredKind" | "identifier" | "debugMetadata"
> & { readonly isPreludeDeclaration?: boolean };

const positionOf = (declaration: NamedDeclaration) =>
  declaration.identifier?.debugMetadata ?? declaration.debugMetadata;

const isWrittenBefore = (a: NamedDeclaration, b: NamedDeclaration): boolean => {
  const from = positionOf(a);
  const to = positionOf(b);
  return (
    !!from &&
    !!to &&
    from.filePath === to.filePath &&
    (from.startLineNumber < to.startLineNumber ||
      (from.startLineNumber === to.startLineNumber &&
        from.startCharacterNumber < to.startCharacterNumber))
  );
};

export function reportDuplicateIdentifier<
  A extends NamedDeclaration,
  B extends NamedDeclaration,
>({
  name,
  first,
  second,
  raiser,
  detail,
}: {
  name: string;
  first: A;
  second: B;
  raiser: ParsedObject;
  detail?: DiagnosticDetail;
}): A | B {
  const swapped =
    !first.isPreludeDeclaration &&
    (!!second.isPreludeDeclaration || isWrittenBefore(second, first));
  const [earlier, later]: [A | B, A | B] = swapped
    ? [second, first]
    : [first, second];
  const existing = earlier.isPreludeDeclaration
    ? `A builtin ${earlier.authoredKind} named \`${name}\` already exists`
    : `A ${earlier.authoredKind} named \`${name}\` already exists on ${positionOf(earlier)}`;
  raiser.Error(
    `Duplicate identifier \`${name}\`. ${existing}`,
    later.identifier?.debugMetadata ? later.identifier : later.debugMetadata,
    false,
    raiser,
    detail,
  );
  if (later.identifier) {
    later.identifier.alreadyHadError = true;
  }
  return earlier;
}
