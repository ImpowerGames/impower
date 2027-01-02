import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "missing-handler": {
    severity: "warning",
    text: "Cannot find function `{{name}}` for this handler — define `function {{name}}() … end`, or use an inline handler `{ … }`.",
  },
  "library-function-as-handler": {
    severity: "warning",
    text: "`{{name}}` is a library function, which a handler runs only as a call — write `{{name}}(…)`, or use an inline handler `{ … }`.",
  },
  "alias-of-own-name": {
    severity: "error",
    text: "`{{alias}}` already names this character, so it cannot be one of its aliases.",
  },
  "repeated-alias": {
    severity: "error",
    text: "`{{alias}}` is listed more than once in these aliases.",
  },
  "alias-of-other-character": {
    severity: "error",
    text: "`{{alias}}` names the character `{{character_other}}`, so it cannot be an alias of `{{character}}`.",
  },
  "unresolved-name": {
    severity: "warning",
    text: "Cannot find {{type}} named `{{name}}`.",
  },
  "unresolved-name-of-any-type": {
    severity: "warning",
    text: "Cannot find `{{name}}`.",
  },
  "unresolved-type-name": {
    severity: "warning",
    text: "Cannot find type named `{{type}}`.",
  },
  "unresolved-type": {
    severity: "warning",
    text: "Cannot find type.",
  },
  "not-assignable": {
    severity: "warning",
    text: "Type `{{type}}` is not assignable to type {{types_expected}}.",
  },
  "image-and-video": {
    severity: "error",
    text: "`{{name}}` is defined as both an image and a video, so `[[show]]` and `[[animate]]` cannot tell which to display: rename one of them.",
  },
  "ambiguous-alias": {
    severity: "warning",
    text: "`{{cue}}` is an alias of more than one character and could name {{characters}}, so this line names none of them: write {{cues}} to say who speaks.",
  },
  "layer-and-character": {
    severity: "warning",
    text: "`{{name}}` names a layer and a character. `hide` and `animate` use the layer.",
  },
  "property-type": {
    severity: "error",
    text: "Cannot assign `{{type}}` to `{{type_expected}}` property.",
  },
});
