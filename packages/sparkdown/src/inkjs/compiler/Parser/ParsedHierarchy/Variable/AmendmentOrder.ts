import type { VariableAssignment } from "./VariableAssignment";

type Declared = readonly [key: string, declaration: VariableAssignment];

const targetOf = (type: string, name: string): string => `${type}/${name}`;

function definitionOf(declaration: VariableAssignment): string | undefined {
  const { structDefinition: struct, variableName } = declaration;
  if (!declaration.isDefineDeclaration) return undefined;
  if (struct) return targetOf(struct.type?.name ?? "", struct.name?.name ?? "");
  if (!variableName.startsWith("$")) return targetOf(variableName, "$default");
  const split = variableName.indexOf("_", 1);
  return targetOf(variableName.slice(1, split), variableName.slice(split + 1));
}

export function withAmendments(
  declarations: Iterable<Declared>,
  amendments: readonly VariableAssignment[],
): Iterable<Declared> {
  if (amendments.length === 0) return declarations;
  const declared = [...declarations];
  const definitions = new Map<string, number>();
  declared.forEach(([, declaration], at) => {
    const definition = definitionOf(declaration);
    if (definition !== undefined) definitions.set(definition, at + 1);
  });
  const placed = new Map<string, number>();
  const slots = new Map<number, VariableAssignment[]>();
  for (const amendment of amendments) {
    const target = targetOf(amendment.amends!.type, amendment.amends!.name);
    const later = declared.findIndex(([, { declaredAt }]) => declaredAt > amendment.declaredAt);
    const slot = Math.max(
      later < 0 ? declared.length : later,
      definitions.get(target) ?? 0,
      placed.get(target) ?? 0,
    );
    placed.set(target, slot);
    const held = slots.get(slot);
    if (held) held.push(amendment);
    else slots.set(slot, [amendment]);
  }
  const ordered: Declared[] = [];
  for (let at = 0; at <= declared.length; at += 1) {
    for (const amendment of slots.get(at) ?? []) ordered.push([amendment.variableName, amendment]);
    if (at < declared.length) ordered.push(declared[at]!);
  }
  return ordered;
}
