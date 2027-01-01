import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "conflicting-portrait-defaults": {
    severity: "warning",
    text: "Portrait folder \"{{portrait}}\" marks more than one default for {{group}}: {{layers}}. Keep default on one of them.",
  },
  "conflicting-portrait-folder-defaults": {
    severity: "warning",
    text: "Folder \"{{folder}}\" in portrait \"{{portrait}}\" marks more than one default for {{group}}: {{layers}}. Keep default on one of them.",
  },
  "portrait-in-portrait": {
    severity: "warning",
    text: "Folder \"{{folder}}\" sits in portrait folder \"{{portrait}}\" but is not a layer of \"{{portrait}}\", so it is read as a portrait of its own. To make it a layer of \"{{portrait}}\", start its name with a number and a space, as in \"10 {{folder}}\".",
  },
  "portrait-in-portrait-folder": {
    severity: "warning",
    text: "Folder \"{{folder}}\" sits in folder \"{{folder_outer}}\" of portrait \"{{portrait}}\" but is not a layer of \"{{portrait}}\", so it is read as a portrait of its own. To make it a layer of \"{{portrait}}\", start its name with a number and a space, as in \"10 {{folder}}\".",
  },
  "stray-raster-layer": {
    severity: "warning",
    text: "Raster file \"{{file}}\" is in folder \"{{folder}}\", which sits directly in assets and not in a portrait folder, so it is neither a layer nor a portrait. Move \"{{folder}}\" into a portrait folder to make it a layer of that portrait.",
  },
  "unnumbered-raster-file": {
    severity: "warning",
    text: "Raster file \"{{file}}\" is omitted from automatic portrait \"{{portrait}}\" because it has no stacking number. Rename it to \"NN {{file}}\" (replace NN with its stacking number), or list it in an explicit layeredimage.",
  },
  "unnumbered-raster-file-in-folder": {
    severity: "warning",
    text: "Raster file \"{{file}}\" in folder \"{{folder}}\" is omitted from automatic portrait \"{{portrait}}\" because it has no stacking number. Rename it to \"NN {{file}}\" (replace NN with its stacking number), or list it in an explicit layeredimage.",
  },
});
