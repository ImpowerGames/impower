import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";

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

export function BarMenuRow({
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
  children: ComponentChildren;
}) {
  return (
    <button
      type="button"
      role={role}
      class="bar-menu-row"
      tabIndex={-1}
      aria-checked={checked}
      aria-disabled={disabled ? "true" : undefined}
      onClick={() => {
        if (!disabled) {
          onPress();
        }
      }}
    >
      <span class="bar-menu-mark">{checked ? mark : null}</span>
      {children}
    </button>
  );
}

export function BarMenuDot() {
  return <span class="bar-menu-dot" />;
}

function useMenuDismissal(
  open: boolean,
  close: () => void,
  buttonRef: RefObject<HTMLElement>,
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
        !buttonRef.current?.contains(target)
      ) {
        close();
      }
    };
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        buttonRef.current?.focus();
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

export interface BarMenuProps {
  id: string;
  label: string;
  buttonLabel?: string;
  title?: string;
  refusal?: string;
  gameHeight?: number;
  button: ComponentChildren;
  onOpen?: () => void;
  children: (close: () => void) => ComponentChildren;
}

export default function BarMenu({
  id,
  label,
  buttonLabel = label,
  title = buttonLabel,
  refusal,
  gameHeight,
  button,
  onOpen,
  children,
}: BarMenuProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const refused = refusal != null;
  const shown = open && !refused;

  useLayoutEffect(() => {
    if (shown) {
      menuRef.current?.querySelector<HTMLElement>(ROWS)?.focus();
    }
  }, [shown]);

  useEffect(() => {
    if (refused) {
      setOpen(false);
    }
  }, [refused]);

  useMenuDismissal(shown, () => setOpen(false), buttonRef, menuRef);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        id={id}
        class="toolbar-button bar-menu-button"
        aria-label={buttonLabel}
        title={refusal ?? title}
        aria-disabled={refused ? "true" : undefined}
        aria-description={refusal}
        aria-haspopup="menu"
        aria-expanded={shown}
        aria-controls={shown ? menuId : undefined}
        onPointerDown={stopPointer}
        onClick={() => {
          if (refused) {
            return;
          }
          if (!open) {
            onOpen?.();
          }
          setOpen(!open);
        }}
      >
        {button}
      </button>
      {shown ? (
        <div class="bar-menu-area" style={{ height: gameHeight }}>
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={label}
            class="bar-menu"
            onPointerDown={stopPointer}
            onKeyDown={moveThroughRows}
            onKeyUp={keepMenuKeys}
            onKeyPress={keepMenuKeys}
          >
            {children(() => {
              setOpen(false);
              buttonRef.current?.focus();
            })}
          </div>
        </div>
      ) : null}
    </>
  );
}
