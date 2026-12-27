import {
  COLOR_SCHEME_SETTINGS,
  type ColorSchemeSetting,
} from "../../../core/classes/messages/SetSimulatedColorSchemeMessage";
import {
  SCREEN_MATCH_MODES,
  SetThemeMessage,
  type ScreenMatchMode,
  type UIReferenceResolution,
} from "../classes/messages/SetThemeMessage";

export const UNKNOWN_COLOR_SCHEME_MESSAGE =
  "ui.color_scheme must be system, light or dark. Using system.";

export const INVALID_SCALE_WITH_SCREEN_SIZE_MESSAGE =
  "ui.scale_with_screen_size must be true or false. Using true.";

export const UNKNOWN_SCREEN_MATCH_MODE_MESSAGE =
  "ui.screen_match_mode must be match, expand or shrink. Using match.";

export const INVALID_SCREEN_MATCH_MESSAGE =
  "ui.match must be a number between 0 and 1. Clamping to [0, 1].";

export const INVALID_REFERENCE_RESOLUTION_MESSAGE =
  "ui.reference_resolution width and height must be positive numbers. Using 1920x1080 fallback.";

export interface ThemeSettingsPort {
  settings(): Record<string, unknown> | undefined;
  warn(message: string): void;
}

const isPositive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

export class ThemeSettings {
  protected readonly _warned = new Set<string>();

  constructor(protected readonly _port: ThemeSettingsPort) {}

  message(variables: Record<string, string>) {
    const breakpoints = this._port.settings()?.["breakpoints"] as Record<string, number> | undefined;
    const settings = this.read();
    return breakpoints
      ? SetThemeMessage.type.request({ breakpoints, ...settings, variables: Object.keys(variables) })
      : undefined;
  }

  read() {
    const settings = this._port.settings() ?? {};
    return {
      scale_with_screen_size: this.scaleWithScreenSize(settings["scale_with_screen_size"]),
      reference_resolution: this.referenceResolution(settings["reference_resolution"]),
      screen_match_mode: this.screenMatchMode(settings["screen_match_mode"]),
      match: this.screenMatch(settings["match"]),
      color_scheme: this.colorScheme(settings["color_scheme"]),
    };
  }

  protected warnOnce(message: string): void {
    if (!this._warned.has(message)) {
      this._warned.add(message);
      this._port.warn(message);
    }
  }

  protected scaleWithScreenSize(setting: unknown): boolean {
    if (typeof setting === "boolean") {
      return setting;
    }
    if (setting != null) {
      this.warnOnce(INVALID_SCALE_WITH_SCREEN_SIZE_MESSAGE);
    }
    return true;
  }

  protected referenceResolution(setting: unknown): UIReferenceResolution {
    const { width, height } = (typeof setting === "object" && setting ? setting : {}) as { width?: unknown; height?: unknown };
    const invalid = (size: unknown) => size != null && !isPositive(size);
    if (setting != null && (typeof setting !== "object" || invalid(width) || invalid(height))) {
      this.warnOnce(INVALID_REFERENCE_RESOLUTION_MESSAGE);
    }
    return { width: isPositive(width) ? width : 1920, height: isPositive(height) ? height : 1080 };
  }

  protected screenMatchMode(setting: unknown): ScreenMatchMode {
    const known = SCREEN_MATCH_MODES.find((mode) => mode === setting);
    if (!known && setting != null) {
      this.warnOnce(UNKNOWN_SCREEN_MATCH_MODE_MESSAGE);
    }
    return known ?? "match";
  }

  protected screenMatch(setting: unknown): number {
    const match = typeof setting === "number" && Number.isFinite(setting) ? Math.min(1, Math.max(0, setting)) : undefined;
    if (setting != null && match !== setting) {
      this.warnOnce(INVALID_SCREEN_MATCH_MESSAGE);
    }
    return match ?? 1;
  }

  protected colorScheme(setting: unknown): ColorSchemeSetting {
    const known = COLOR_SCHEME_SETTINGS.find((scheme) => scheme === setting);
    if (!known && setting != null) {
      this.warnOnce(UNKNOWN_COLOR_SCHEME_MESSAGE);
    }
    return known ?? "system";
  }
}
