import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "text-effect-named-as-tag": {
    severity: "warning",
    text: "Text effect `{{name}}` shares its name with the built-in `<{{tag}}>` tag; `<{{name}}>` will play the built-in tag, not this effect.",
  },
});
