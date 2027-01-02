import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "conflicting-picture-defaults": {
    severity: "warning",
    text: "Picture `{{picture}}` marks more than one default for `{{group}}`. Keep `default` on only one of {{files}}.",
  },
  "unnamed-layer-file": {
    severity: "warning",
    text: "Layer file `{{file}}` has no name after its stacking number. Name the layer.",
    example: "{{file_plain}}",
  },
  "unnumbered-layer": {
    severity: "warning",
    text: "Picture `{{picture}}` mixes numbered and unnumbered layers. `{{file}}` has no stacking number, so it stacks below the numbered layers. Number every layer, or none.",
    example: "{{file_numbered}}",
  },
  "unnumbered-layers": {
    severity: "warning",
    text: "Picture `{{picture}}` mixes numbered and unnumbered layers. There is no stacking number on {{files}}, so they stack below the numbered layers. Number every layer, or none.",
    example: "{{file_numbered}}",
  },
});
