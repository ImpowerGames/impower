import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "mismatched-layer-size": {
    severity: "warning",
    text: "Layer file \"{{file}}\" is {{size}} pixels, but picture \"{{picture}}\" is {{size_picture}}, the size of its bottom layer \"{{file_bottom}}\". Morphs do not play on \"{{picture}}\" while its layer files differ in size. Export every layer at the document size.",
  },
  "unchecked-layer-size": {
    severity: "information",
    text: "Layer file `{{file}}` of picture `{{picture}}` was not checked for its pixel size, because it carries Exif data, which can change the size it is drawn at. Morphs do not play on `{{picture}}` if its layer files differ in size. To have this file checked, export it again without metadata.",
  },
});
