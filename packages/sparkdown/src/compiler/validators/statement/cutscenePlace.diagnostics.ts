import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "cutscene-without-image": {
    severity: "warning",
    text: "`layout cutscene` has no `image`, so a video played with `[[play]]` has nowhere to show, and only its sound plays. Write an `image` where the video goes.",
    example: "replace layout cutscene { image }",
  },
});
