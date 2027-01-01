import { report } from "../compiler/diagnostics/defineDiagnostics.ts";
import { parseLayerName } from "./parseLayerName";
import type {
  AttributeDiagnostic,
  AttributeFolder,
  AttributeLayerInput,
  AttributeVocabulary,
} from "./types";
import entries from "./vocabulary.diagnostics.ts";

export const ATTRIBUTE_VOCABULARY_VERSION = 5;
export const ATTRIBUTE_ROOT = "$root";

const folder = (name: string, parent?: string): AttributeFolder => ({
  name,
  ...(parent === undefined ? {} : { parent }),
  defaults: Object.create(null),
  options: Object.create(null),
});

const append = (
  record: Record<string, string[]>,
  group: string,
  options: readonly string[],
) => {
  const values = record[group] ?? (record[group] = []);
  for (const option of options)
    if (!values.includes(option)) values.push(option);
};

export const buildAttributeVocabulary = (
  inputs: readonly AttributeLayerInput[],
): AttributeVocabulary => {
  const vocabulary: AttributeVocabulary = {
    version: ATTRIBUTE_VOCABULARY_VERSION,
    layers: [],
    folders: Object.create(null),
    groups: Object.create(null),
    diagnostics: [],
  };
  vocabulary.folders[ATTRIBUTE_ROOT] = folder("root");
  const keys = new Set(inputs.map((input) => input.key));
  for (const input of inputs) {
    const parent =
      input.parent && keys.has(input.parent) ? input.parent : ATTRIBUTE_ROOT;
    const parsed = input.name
      ? parseLayerName(input.name, input.key)
      : { label: "", conditions: [], default: false, diagnostics: [] };
    vocabulary.layers.push({ ...input, parent, parsed });
    vocabulary.folders[input.key] = folder(input.name || input.key, parent);
    vocabulary.diagnostics.push(...parsed.diagnostics.map((diagnostic) => ({ ...diagnostic, path: input.key })));
  }
  for (const layer of vocabulary.layers) {
    const scope = vocabulary.folders[layer.parent]!;
    for (const condition of layer.parsed.conditions) {
      const group =
        vocabulary.groups[condition.group] ??
        (vocabulary.groups[condition.group] = { options: [], switch: false });
      for (const option of condition.options)
        if (!group.options.includes(option)) group.options.push(option);
      append(scope.options, condition.group, condition.options);
      if (layer.parsed.default && condition.options[0])
        append(scope.defaults, condition.group, [condition.options[0]]);
    }
  }
  for (const group of Object.values(vocabulary.groups)) {
    group.switch =
      group.options.length > 0 &&
      group.options.every((option) => option === "on" || option === "off");
    if (group.switch) {
      for (const option of ["on", "off"])
        if (!group.options.includes(option)) group.options.push(option);
    }
  }
  for (const [path, scope] of Object.entries(vocabulary.folders)) {
    for (const [group, options] of Object.entries(scope.defaults)) {
      if (options.length > 1) {
        const written = { folder: scope.name, group, options: options.join(", ") };
        vocabulary.diagnostics.push({
          path,
          group,
          folder: scope.name,
          report: report(entries["conflicting-folder-defaults"], written),
          artworkReport: report(entries["conflicting-artwork-folder-defaults"], { ...written, path }),
        });
      }
    }
  }
  const layers = new Map(vocabulary.layers.map((layer) => [layer.key, layer]));
  for (const layer of vocabulary.layers) {
    const inherited = new Map<string, string[]>();
    const visited = new Set<string>([layer.key]);
    let parent = layers.get(layer.parent);
    while (parent && !visited.has(parent.key)) {
      visited.add(parent.key);
      for (const condition of parent.parsed.conditions) {
        const previous = inherited.get(condition.group);
        inherited.set(condition.group, previous === undefined ? condition.options :
          previous.filter((a) => condition.options.includes(a)));
      }
      parent = layers.get(parent.parent);
    }
    for (const condition of layer.parsed.conditions) {
      const previous = inherited.get(condition.group);
      if (previous !== undefined && !previous.some((a) => condition.options.includes(a))) {
        const written = { layer: layer.name, group: condition.group };
        vocabulary.diagnostics.push({
          path: layer.key,
          layer: layer.name,
          group: condition.group,
          report: report(entries["contradictory-inherited-condition"], written),
          artworkReport: report(entries["contradictory-inherited-artwork-condition"], { ...written, path: layer.key }),
        });
      }
    }
  }
  return vocabulary;
};

export const diagnoseRareAttributeOptions = (
  vocabularies: readonly AttributeVocabulary[],
): AttributeDiagnostic[] => {
  const occurrences = new Map<string, { count: number; group: string; option: string; layer: string; path: string }>();
  for (const vocabulary of vocabularies) {
    for (const layer of vocabulary.layers) {
      const seen = new Set<string>();
      for (const condition of layer.parsed.conditions) {
        for (const option of condition.options) {
          const key = condition.group + "." + option;
          if (seen.has(key)) continue;
          seen.add(key);
          const item = occurrences.get(key) ?? { count: 0, group: condition.group, option, layer: layer.name, path: layer.key };
          item.count++;
          occurrences.set(key, item);
        }
      }
    }
  }
  const close = (a: string, b: string): boolean => {
    if (a === b || Math.min(a.length, b.length) < 3 || Math.abs(a.length - b.length) > 1) return false;
    if (a.length === b.length) {
      const differing = [...a].flatMap((char, index) => char === b[index] ? [] : [index]);
      if (differing.length === 1) return true;
      const [i, j] = differing;
      return differing.length === 2 && j === i! + 1 && a[i!] === b[j!] && a[j!] === b[i!];
    }
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    let index = 0;
    while (index < short.length && short[index] === long[index]) index++;
    return short.slice(index) === long.slice(index + 1);
  };
  const diagnostics: AttributeDiagnostic[] = [];
  for (const item of occurrences.values()) {
    if (item.count !== 1) continue;
    const neighbor = [...occurrences.values()].find((candidate) => candidate.count >= 2 && (
      (candidate.group === item.group && close(candidate.option, item.option)) ||
      (candidate.option === item.option && close(candidate.group, item.group))
    ));
    if (!neighbor) continue;
    const written = { option: `${item.group}.${item.option}`, option_similar: `${neighbor.group}.${neighbor.option}`, layer_count: neighbor.count };
    diagnostics.push({
      group: item.group,
      layer: item.layer,
      path: item.path,
      report: report(entries["rare-attribute-option"], written),
      artworkReport: report(entries["rare-artwork-attribute-option"], { ...written, path: item.path }),
    });
  }
  return diagnostics;
};

export const attributeVocabularyCacheKey = (
  path: string,
  lastModified: number,
  size: number,
): string =>
  JSON.stringify([ATTRIBUTE_VOCABULARY_VERSION, path, lastModified, size]);
