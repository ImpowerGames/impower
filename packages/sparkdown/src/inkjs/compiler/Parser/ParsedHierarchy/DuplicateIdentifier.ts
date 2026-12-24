import { DUPLICATE_NAME_CODE } from "../../../../compiler/types/diagnosticTypes";
import type { ParsedObject } from "./Object";

export type NamedDeclaration = Pick<
  ParsedObject,
  "authoredKind" | "identifier" | "debugMetadata"
> & { readonly isPreludeDeclaration?: boolean };

const positionOf = (declaration: NamedDeclaration) =>
  declaration.identifier?.debugMetadata ?? declaration.debugMetadata;

export const duplicateIdentifierMessage = (name: string, kind: string, place: unknown): string =>
  `Duplicate identifier \`${name}\`. A ${kind} named \`${name}\` already exists on ${place}`;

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
}: {
  name: string;
  first: A;
  second: B;
  raiser: ParsedObject;
}): A | B {
  const swapped =
    !first.isPreludeDeclaration &&
    (!!second.isPreludeDeclaration || isWrittenBefore(second, first));
  const [earlier, later]: [A | B, A | B] = swapped
    ? [second, first]
    : [first, second];
  raiser.Error(
    earlier.isPreludeDeclaration
      ? `Duplicate identifier \`${name}\`. A builtin ${earlier.authoredKind} named \`${name}\` already exists`
      : duplicateIdentifierMessage(name, earlier.authoredKind, positionOf(earlier)),
    later.identifier?.debugMetadata ? later.identifier : later.debugMetadata,
    false,
    raiser,
    { code: DUPLICATE_NAME_CODE },
  );
  if (later.identifier) {
    later.identifier.alreadyHadError = true;
  }
  return earlier;
}
