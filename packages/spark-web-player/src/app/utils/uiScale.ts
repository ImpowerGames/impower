import type { ScreenMatchMode, UIReferenceResolution } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SetThemeMessage";

export interface UIScalingConfig {
  scale_with_screen_size: boolean;
  reference_resolution: UIReferenceResolution;
  screen_match_mode: ScreenMatchMode;
  match: number;
}

const DEFAULT_REFERENCE_RESOLUTION: UIReferenceResolution = { width: 1920, height: 1080 };

export function scalingConfigOf(params: {
  scale_with_screen_size?: boolean;
  reference_resolution?: UIReferenceResolution;
  screen_match_mode?: ScreenMatchMode;
  match?: number;
}): UIScalingConfig {
  return {
    scale_with_screen_size: params.scale_with_screen_size ?? true,
    reference_resolution: params.reference_resolution ?? DEFAULT_REFERENCE_RESOLUTION,
    screen_match_mode: params.screen_match_mode ?? "match",
    match: params.match ?? 1,
  };
}

export function computeUIScale(
  viewportWidth: number,
  viewportHeight: number,
  config: Partial<UIScalingConfig>,
): number {
  if (config.scale_with_screen_size === false) {
    return 1;
  }
  if (!(viewportWidth > 0) || !(viewportHeight > 0)) {
    return 1;
  }
  const rawWidth = config.reference_resolution?.width;
  const rawHeight = config.reference_resolution?.height;
  const refWidth =
    typeof rawWidth === "number" && Number.isFinite(rawWidth) && rawWidth > 0
      ? rawWidth
      : DEFAULT_REFERENCE_RESOLUTION.width;
  const refHeight =
    typeof rawHeight === "number" && Number.isFinite(rawHeight) && rawHeight > 0
      ? rawHeight
      : DEFAULT_REFERENCE_RESOLUTION.height;
  const rx = viewportWidth / refWidth;
  const ry = viewportHeight / refHeight;
  const mode = config.screen_match_mode ?? "match";
  if (mode === "expand") {
    return Math.min(rx, ry);
  }
  if (mode === "shrink") {
    return Math.max(rx, ry);
  }
  const rawMatch =
    typeof config.match === "number" && Number.isFinite(config.match) ? config.match : 1;
  const m = Math.min(1, Math.max(0, rawMatch));
  if (m === 0) {
    return rx;
  }
  if (m === 1) {
    return ry;
  }
  return Math.pow(rx, 1 - m) * Math.pow(ry, m);
}
