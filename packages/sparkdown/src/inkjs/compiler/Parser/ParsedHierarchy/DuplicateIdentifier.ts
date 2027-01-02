import { DUPLICATE_NAME_CODE, type NamedScriptData } from "../../../../compiler/types/diagnosticTypes";
import { isLibraryFunctionName } from "../../../../program/stdlib/libraryFunctionNames";
import type { ParsedObject } from "./Object";

export type NamedDeclaration = Pick<
  ParsedObject,
  "authoredKind" | "identifier" | "debugMetadata"
> &
  Partial<Pick<ParsedObject, "hidesLibraryFunction" | "hidesBuiltinGlobal">> & {
    readonly isPreludeDeclaration?: boolean;
  };

export const refusedLibraryFunctionName = ({
  identifier,
  hidesLibraryFunction,
}: NamedDeclaration): string | undefined =>
  hidesLibraryFunction
    ? identifier?.name.split(".").find(isLibraryFunctionName)
    : undefined;

const isRefusedForLibraryName = (
  declaration: NamedDeclaration,
  builtinGlobalNames: ReadonlySet<string>,
): boolean =>
  refusedLibraryFunctionName(declaration) !== undefined ||
  (!!declaration.hidesBuiltinGlobal &&
    builtinGlobalNames.has(declaration.identifier?.name ?? ""));

const positionOf = (declaration: NamedDeclaration) =>
  declaration.identifier?.debugMetadata ?? declaration.debugMetadata;

const namedScriptData = (declaration: NamedDeclaration): { data?: NamedScriptData } => {
  const namedScript = declaration.isPreludeDeclaration ? undefined : positionOf(declaration)?.filePath;
  return namedScript ? { data: { namedScript } } : {};
};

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

const inWrittenOrder = <A extends NamedDeclaration, B extends NamedDeclaration>(
  first: A,
  second: B,
): [earlier: A | B, later: A | B] =>
  !first.isPreludeDeclaration && (!!second.isPreludeDeclaration || isWrittenBefore(second, first))
    ? [second, first]
    : [first, second];

const markReported = ({ identifier }: NamedDeclaration): void => {
  if (identifier) identifier.alreadyHadError = true;
};

export function earlierDefine<A extends NamedDeclaration, B extends NamedDeclaration>(first: A, second: B): A | B {
  const [earlier, later] = inWrittenOrder(first, second);
  markReported(later);
  return earlier;
}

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
  const [earlier, later] = inWrittenOrder(first, second);
  const { builtinGlobalNames } = raiser.story;
  if (
    isRefusedForLibraryName(earlier, builtinGlobalNames) ||
    isRefusedForLibraryName(later, builtinGlobalNames)
  ) {
    return earlier;
  }
  raiser.Error(
    earlier.isPreludeDeclaration
      ? `Duplicate identifier \`${name}\`. A builtin ${earlier.authoredKind} named \`${name}\` already exists`
      : duplicateIdentifierMessage(name, earlier.authoredKind, positionOf(earlier)),
    later.identifier?.debugMetadata ? later.identifier : later.debugMetadata,
    false,
    raiser,
    { code: DUPLICATE_NAME_CODE, ...namedScriptData(earlier) },
  );
  markReported(later);
  return earlier;
}
