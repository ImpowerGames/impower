import type {
  PreviewPlayMode,
  PreviewSettingChange,
  PreviewSettings,
} from "@impower/spark-editor-protocol/src/protocols/preview/PreviewSettingsMessages";
import { CheckIcon, CogIcon } from "@impower/impower-ui/icons";
import { Fragment } from "preact";
import { useId } from "preact/hooks";
import BarMenu, { BarMenuDot, BarMenuRow } from "./BarMenu";

const PREVIEW_SETTINGS = "Preview settings";

const OPEN_IN_SETTINGS = "Open in Settings";

type PreviewSwitch = Exclude<PreviewSettingChange["setting"], "startingMode">;

const SWITCH_SECTIONS: readonly (readonly [PreviewSwitch, string])[][] = [
  [
    ["followsCursor", "Game preview follows cursor"],
    ["followsPlayed", "Game preview follows played choices and values"],
    ["autoPlayBeats", "Auto-play beats"],
  ],
  [
    ["playAudio", "Play beat audio"],
    ["playInspectorAudio", "Play inspector audio"],
  ],
];

const PLAY_MODES: readonly (readonly [PreviewPlayMode, string])[] = [
  ["visualNovel", "Visual Novel"],
  ["interactiveFiction", "Interactive Fiction"],
];

export interface PreviewSettingsControl {
  values: PreviewSettings;
  onChange?: (change: PreviewSettingChange) => void;
  onOpenSettings?: () => void;
}

function MenuRows({
  values,
  running,
  onChange,
  onOpenSettings,
}: {
  values: PreviewSettings;
  running: boolean;
  onChange?: (change: PreviewSettingChange) => void;
  onOpenSettings: () => void;
}) {
  const playAsId = useId();
  const shown = (setting: PreviewSwitch) =>
    values[setting] && !(setting === "autoPlayBeats" && values.autoPlayHeldOff);

  return (
    <>
      {SWITCH_SECTIONS.map((section) => (
        <Fragment key={section[0]![0]}>
          {section.map(([setting, name]) => (
            <BarMenuRow
              key={setting}
              role="menuitemcheckbox"
              checked={shown(setting)}
              disabled={
                running ||
                (setting === "autoPlayBeats" && values.autoPlayHeldOff)
              }
              mark={<CheckIcon />}
              onPress={() => onChange?.({ setting, value: !shown(setting) })}
            >
              <span>{name}</span>
            </BarMenuRow>
          ))}
          <div role="separator" class="bar-menu-divider" />
        </Fragment>
      ))}
      <div role="group" aria-labelledby={playAsId}>
        <div id={playAsId} class="bar-menu-heading">
          Play as
        </div>
        {PLAY_MODES.map(([mode, name]) => (
          <BarMenuRow
            key={mode}
            role="menuitemradio"
            checked={values.startingMode === mode}
            mark={<BarMenuDot />}
            onPress={() => onChange?.({ setting: "startingMode", value: mode })}
          >
            <span>{name}</span>
          </BarMenuRow>
        ))}
      </div>
      <div role="separator" class="bar-menu-divider" />
      <BarMenuRow role="menuitem" onPress={onOpenSettings}>
        <span>{OPEN_IN_SETTINGS}</span>
      </BarMenuRow>
    </>
  );
}

export default function PreviewSettingsMenu({
  control: { values, onChange, onOpenSettings },
  running,
  gameHeight,
  onOpenMenu,
}: {
  control: PreviewSettingsControl;
  running: boolean;
  gameHeight?: number;
  onOpenMenu?: () => void;
}) {
  return (
    <BarMenu
      id="preview-settings-button"
      label={PREVIEW_SETTINGS}
      gameHeight={gameHeight}
      onOpen={onOpenMenu}
      button={<CogIcon />}
    >
      {(close) => (
        <MenuRows
          values={values}
          running={running}
          onChange={onChange}
          onOpenSettings={() => {
            close();
            onOpenSettings?.();
          }}
        />
      )}
    </BarMenu>
  );
}
