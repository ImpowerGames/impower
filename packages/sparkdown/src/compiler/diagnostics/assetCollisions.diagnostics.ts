import { defineDiagnostics } from "./defineDiagnostics.ts";

export default defineDiagnostics({
  "asset-collision": {
    severity: "warning",
    text: "Asset name collision: `{{name}}` ({{type}}) is provided by more than one file.\nThe name could mean {{paths}}, so a script that references `{{name}}` is ambiguous. Rename or remove one of them.",
    note: "provides `{{name}}`",
  },
  "asset-collision-in-file": {
    severity: "warning",
    text: "Asset name collision: `{{name}}` ({{type}}) is provided by more than one file.\nThe name could mean {{paths}}, so a script that references `{{name}}` is ambiguous. Rename or remove one of them.",
    note: "also provides `{{name}}`",
  },
});
