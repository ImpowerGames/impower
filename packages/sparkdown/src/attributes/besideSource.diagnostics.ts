import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "conflicting-picture-defaults": {
    severity: "warning",
    text: "Picture \"{{picture}}\" marks more than one default for {{group}}: {{files}}. Keep default on one of them.",
  },
  "unnamed-layer-file": {
    severity: "warning",
    text: "Layer file \"{{file}}\" has no name after its stacking number. Name the layer, as in {{picture}} blush.png or {{picture}} face.happy.png.",
  },
  "unnumbered-layer": {
    severity: "warning",
    text: "Picture \"{{picture}}\" mixes numbered and unnumbered layers. {{file}} has no stacking number, so it stacks below the numbered layers. Number every layer, as in {{file_numbered}}, or none.",
  },
  "unnumbered-layers": {
    severity: "warning",
    text: "Picture \"{{picture}}\" mixes numbered and unnumbered layers. {{files}} have no stacking number, so they stack below the numbered layers. Number every layer, as in {{file_numbered}}, or none.",
  },
});
