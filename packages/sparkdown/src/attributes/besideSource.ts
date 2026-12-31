import type { File } from "../compiler/types/programTypes";
import { fileNameOfUri } from "./filePath";
import { imageThingsOf, type ImagePicture } from "./imageFileName";
import type { Reported } from "../compiler/types/diagnosticTypes";
import entries from "./besideSource.diagnostics.ts";
import type { AttributeDiagnostic } from "./types";
import { ATTRIBUTE_ROOT, buildAttributeVocabulary } from "./vocabulary";
import { report } from "../compiler/diagnostics/defineDiagnostics.ts";
import { wordedCode } from "../compiler/diagnostics/wordedDiagnostics";
import vocabularyEntries from "./vocabulary.diagnostics.ts";

const hiddenNameOf = (uri: string) => `$raster:${uri}`;

const conflictingDefaults = (
  picture: ImagePicture,
  keys: Map<string, string>,
  diagnostic: AttributeDiagnostic,
  layers: { key: string; default: boolean; groups: string[] }[],
): AttributeDiagnostic[] => {
  const marked = layers.filter((layer) => layer.default && layer.groups.includes(diagnostic.group!));
  const files = marked.map((layer) => keys.get(layer.key)!);
  return marked.map((layer) => ({
    group: diagnostic.group,
    folder: diagnostic.folder,
    path: layer.key,
    report: report(entries["conflicting-picture-defaults"], { picture: picture.name, group: diagnostic.group!, files: files.join(", ") }),
  }));
};

export const createBesideImageDefinitions = (
  files: readonly File[],
  defined: (name: string) => boolean,
) => {
  const byUri = new Map<string, File>();
  for (const file of files) if (file.type === "image") byUri.set(file.uri, file);
  const images: Record<string, any> = Object.create(null);
  const layeredImages: Record<string, any> = Object.create(null);
  const diagnostics: { uri: string; report: Reported }[] = [];
  const layered: string[] = [];
  for (const thing of imageThingsOf(byUri.keys())) {
    for (const picture of thing.pictures) {
      if (!picture.layers.length) continue;
      if (defined(picture.name)) continue;
      layered.push(picture.name);
      const members = [
        ...(picture.path === undefined ? [] : [{ path: picture.path, layer: "", base: true }]),
        ...picture.layers.map((layer) => ({ ...layer, base: false })),
      ];
      const assets: Record<string, any> = Object.create(null);
      const keys = new Map<string, string>();
      const inputs: { key: string; name: string }[] = [];
      const unnamed: AttributeDiagnostic[] = [];
      for (const member of members) {
        const leaf = fileNameOfUri(member.path);
        const key = Object.hasOwn(assets, leaf) ? member.path : leaf;
        const name = hiddenNameOf(member.path);
        images[name] = { ...byUri.get(member.path)!, $type: "image", $name: name };
        assets[key] = { $type: "image", $name: name };
        keys.set(key, leaf);
        inputs.push({ key, name: member.layer });
        if (!member.base && !member.layer) {
          unnamed.push({
            path: key,
            layer: "",
            report: report(entries["unnamed-layer-file"], { file: leaf, file_plain: `${picture.name} blush.png`, file_option: `${picture.name} face.happy.png` }),
          });
        }
      }
      const vocabulary = buildAttributeVocabulary(inputs);
      vocabulary.diagnostics.push(...unnamed);
      const layers = vocabulary.layers.map((layer) => ({
        key: layer.key,
        default: layer.parsed.default,
        groups: layer.parsed.conditions.map((condition) => condition.group),
      }));
      vocabulary.diagnostics = vocabulary.diagnostics.flatMap((diagnostic) =>
        wordedCode(diagnostic) === vocabularyEntries["conflicting-folder-defaults"].code && diagnostic.path === ATTRIBUTE_ROOT
          ? conflictingDefaults(picture, keys, diagnostic, layers)
          : [diagnostic],
      );
      layeredImages[picture.name] = {
        $type: "layeredimage",
        $name: picture.name,
        uri: members[0]!.path,
        assets,
        attribute_vocabulary: vocabulary,
      };
      if (picture.unnumbered.length) {
        const unnumbered = picture.unnumbered.map(fileNameOfUri);
        const written = { picture: picture.name, file_numbered: unnumbered[0]!.replace(" ", " 10 ") };
        const mixed =
          unnumbered.length === 1
            ? report(entries["unnumbered-layer"], { ...written, file: unnumbered[0]! })
            : report(entries["unnumbered-layers"], { ...written, files: unnumbered.join(", ") });
        for (const uri of picture.unnumbered) diagnostics.push({ uri, report: mixed });
      }
    }
  }
  return { images, layeredImages, layered, diagnostics };
};
