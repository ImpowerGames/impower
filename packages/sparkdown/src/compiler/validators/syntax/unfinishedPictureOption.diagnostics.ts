import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unfinished-picture-option": {
    severity: "error",
    text: "Expected a picture option after `{{mark}}`.",
  },
  "second-dot-in-picture-option": {
    severity: "error",
    text: "The picture option `{{option}}` takes no second `.`. Another option starts with `:`.",
  },
  "dot-before-picture-options": {
    severity: "error",
    text: "A picture's options start with `:`, not `.`.",
    example: "image.mia:face.sad",
  },
  "unread-picture-text": {
    severity: "error",
    text: "`{{text}}` cannot be part of a picture reference. The words of a picture's name and options are letters and digits joined by `_`.",
  },
});
