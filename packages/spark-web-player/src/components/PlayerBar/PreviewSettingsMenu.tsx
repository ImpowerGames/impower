import type {
  PreviewPlayMode,
  PreviewSettingChange,
  PreviewSettings,
} from "@impower/spark-editor-protocol/src/protocols/preview/PreviewSettingsMessages";
import { CheckIcon, CogIcon } from "@impower/impower-ui/icons";
import { Fragment, type ComponentChildren, type RefObject } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";

const PREVIEW_SETTINGS = "Preview settings";

const OPEN_IN_SETTINGS = "Open in Settings";

type PreviewSwitch = Exclude<PreviewSettingChange["setting"], "startingMode">;

const SWITCH_SECTIONS: readonly (readonly [PreviewSwitch, string])[][] = [
  [
    ["followsCursor", "Game preview follows cursor"],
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

const ROWS = '[role^="menuitem"]';

const MENU_STEPS: Record<string, (index: number, count: number) => number> = {
  ArrowDown: (index, count) => (index + 1) % count,
  ArrowUp: (index, count) => (index <= 0 ? count : index) - 1,
  Home: () => 0,
  End: (_, count) => count - 1,
};

const stopPointer = (e: PointerEvent) => e.stopPropagation();

const keepMenuKeys = (e: KeyboardEvent) => {
  if (e.key === " " || e.key === "Enter" || e.key in MENU_STEPS) {
    e.stopPropagation();
  }
};

const moveThroughRows = (e: KeyboardEvent) => {
  keepMenuKeys(e);
  const step = MENU_STEPS[e.key];
  if (!step || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) {
    return;
  }
  e.preventDefault();
  const rows = [
    ...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(ROWS),
  ];
  const index = rows.indexOf(document.activeElement as HTMLElement);
  rows[step(index, rows.length)]?.focus();
};

export interface PreviewSettingsControl {
  values: PreviewSettings;
  menuHost: RefObject<HTMLElement>;
  onOpenMenu?: () => void;
  onChange?: (change: PreviewSettingChange) => void;
  onOpenSettings?: () => void;
}

function MenuRow({
  role,
  checked,
  disabled,
  mark,
  onPress,
  children,
}: {
  role: "menuitem" | "menuitemcheckbox" | "menuitemradio";
  checked?: boolean;
  disabled?: boolean;
  mark?: ComponentChildren;
  onPress: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      role={role}
      class="preview-settings-row"
      tabIndex={-1}
      aria-checked={checked}
      aria-disabled={disabled ? "true" : undefined}
      onClick={() => {
        if (!disabled) {
          onPress();
        }
      }}
    >
      <span class="preview-settings-mark">{checked ? mark : null}</span>
      <span>{children}</span>
    </button>
  );
}

function useMenuDismissal(
  open: boolean,
  close: () => void,
  gearRef: RefObject<HTMLElement>,
  menuRef: RefObject<HTMLElement>,
) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOnOutsidePress = (e: Event) => {
      const target = e.target as Node;
      if (
        !menuRef.current?.contains(target) &&
        !gearRef.current?.contains(target)
      ) {
        close();
      }
    };
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        gearRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePress, true);
    document.addEventListener("click", closeOnOutsidePress, true);
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePress, true);
      document.removeEventListener("click", closeOnOutsidePress, true);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [open]);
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
            <MenuRow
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
              {name}
            </MenuRow>
          ))}
          <div role="separator" class="preview-settings-divider" />
        </Fragment>
      ))}
      <div role="group" aria-labelledby={playAsId}>
        <div id={playAsId} class="preview-settings-heading">
          Play as
        </div>
        {PLAY_MODES.map(([mode, name]) => (
          <MenuRow
            key={mode}
            role="menuitemradio"
            checked={values.startingMode === mode}
            mark={<span class="preview-settings-dot" />}
            onPress={() => onChange?.({ setting: "startingMode", value: mode })}
          >
            {name}
          </MenuRow>
        ))}
      </div>
      <div role="separator" class="preview-settings-divider" />
      <MenuRow role="menuitem" onPress={onOpenSettings}>
        {OPEN_IN_SETTINGS}
      </MenuRow>
    </>
  );
}

export default function PreviewSettingsMenu({
  control: { values, menuHost, onOpenMenu, onChange, onOpenSettings },
  running,
}: {
  control: PreviewSettingsControl;
  running: boolean;
}) {
  const [open, setOpen] = useState(false);
  const gearRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useLayoutEffect(() => {
    if (open) {
      menuRef.current?.querySelector<HTMLElement>(ROWS)?.focus();
    }
  }, [open]);

  useMenuDismissal(open, () => setOpen(false), gearRef, menuRef);

  const menu = (
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-label={PREVIEW_SETTINGS}
      class="preview-settings-menu"
      onPointerDown={stopPointer}
      onKeyDown={moveThroughRows}
      onKeyUp={keepMenuKeys}
      onKeyPress={keepMenuKeys}
    >
      <MenuRows
        values={values}
        running={running}
        onChange={onChange}
        onOpenSettings={() => {
          setOpen(false);
          onOpenSettings?.();
        }}
      />
    </div>
  );

  return (
    <>
      <button
        ref={gearRef}
        type="button"
        id="preview-settings-button"
        class="toolbar-button"
        aria-label={PREVIEW_SETTINGS}
        title={PREVIEW_SETTINGS}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onPointerDown={stopPointer}
        onClick={() => {
          if (!open) {
            onOpenMenu?.();
          }
          setOpen(!open);
        }}
      >
        <CogIcon />
      </button>
      {open && menuHost.current ? createPortal(menu, menuHost.current) : null}
    </>
  );
}
