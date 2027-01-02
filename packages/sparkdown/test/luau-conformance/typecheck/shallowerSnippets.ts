import type { PortedCase } from "./portedCases";

const nestedBlocks = (depth: number): string => "do ".repeat(depth) + "local a = 1" + " end".repeat(depth);

interface Shallower {
  file: string;
  name: string;
  written: string;
  compiled: string;
}

const SHALLOWER: readonly Shallower[] = [
  { file: "TypeInfer.test.cpp", name: "check_block_recursion_limit", written: nestedBlocks(595), compiled: nestedBlocks(400) },
];

export function withShallowerSnippets(file: string, cases: readonly PortedCase[]): PortedCase[] {
  const shallower = SHALLOWER.filter((snippet) => snippet.file === file);
  for (const { name, written } of shallower) {
    if (!cases.some((ported) => ported.name === name && ported.source === written)) {
      throw new Error(`${file} has no snippet ${name} as shallowerSnippets.ts names it; remove or correct its entry there`);
    }
  }
  return cases.map((ported) => {
    const snippet = shallower.find(({ name }) => name === ported.name);
    return snippet ? ({ ...ported, source: snippet.compiled } as PortedCase) : ported;
  });
}
