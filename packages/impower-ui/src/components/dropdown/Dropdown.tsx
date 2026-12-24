import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { cva, type VariantProps } from "class-variance-authority";
import {
  type ComponentChildren,
  createContext,
  type JSX,
  type RefObject,
} from "preact";
import { flushSync } from "preact/compat";
import {
  type MutableRef,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import { useLayout } from "../../hooks/useLayout";
import { menuFormFor, touchPointer, type MenuForm, type MenuSheetOn } from "../../layout/menuForm";
import { cn } from "../../utils/cn";
import "../../utils/uniqueIds";
import { registerFocusReturn } from "../../utils/focusReturn";
import { focusAsInput, lastInputWasKeyboard } from "../../utils/inputModality";
import { KEEP_CLEAR_MARGIN, type KeepClear, useClearLine } from "../../utils/keepClear";
import { portalContainer } from "../../utils/portalContainer";
import { swallowTap } from "../../utils/swallowTap";
import { DialogTitle, Sheet } from "../dialog/Dialog";
import { CheckIcon } from "../icon/icons.generated";

type MenuCtx = {
  mode: MenuForm;
  formFor: (openingPointer: string | undefined) => MenuForm;
  open: boolean;
  setOpen: (open: boolean) => void;
  trigger: RefObject<HTMLElement>;
  opener: MutableRef<string | undefined>;
  returnsFocus: MutableRef<boolean>;
  modal: boolean;
  handingOff: boolean;
  handOff: () => void;
};
const ModeContext = createContext<MenuCtx>({
  mode: "menu",
  formFor: () => "menu",
  open: false,
  setOpen: () => {},
  trigger: { current: null },
  opener: { current: undefined },
  returnsFocus: { current: true },
  modal: true,
  handingOff: false,
  handOff: () => {},
});
const useMenuCtx = () => useContext(ModeContext);

const dropdownSeparatorVariants = cva("h-px bg-edge", {
  variants: {
    inset: {
      true: "",
      false: "-mx-1.5",
    },
    spacing: {
      default: "my-1.5",
      tight: "my-1",
    },
  },
  defaultVariants: { inset: false, spacing: "default" },
});

export type DropdownSeparatorSpacing = NonNullable<
  VariantProps<typeof dropdownSeparatorVariants>["spacing"]
>;

export function DropdownSeparator({
  inset,
  spacing,
  class: className,
}: VariantProps<typeof dropdownSeparatorVariants> & { class?: string }) {
  return (
    <DropdownMenuPrimitive.Separator
      class={cn(dropdownSeparatorVariants({ inset, spacing }), className)}
    />
  );
}

export const dropdownLabelVariants = cva("", {
  variants: {
    inset: {
      default: "px-3",
      narrow: "px-2.5",
    },
    variant: {
      default: "pt-2 pb-1.5 text-ink",
      heading:
        "pt-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted",
    },
  },
  defaultVariants: { inset: "default", variant: "default" },
});

export type DropdownLabelVariant = NonNullable<
  VariantProps<typeof dropdownLabelVariants>["variant"]
>;

export function DropdownLabel({
  class: className,
  variant,
  inset,
  id,
  children,
}: {
  class?: string;
  variant?: DropdownLabelVariant;
  inset?: DropdownItemInset;
  id?: string;
  children?: ComponentChildren;
}) {
  const ctx = useMenuCtx();
  const classes = cn(dropdownLabelVariants({ inset, variant }), className);
  if (ctx.mode === "sheet") {
    return (
      <div id={id} class={classes}>
        {children}
      </div>
    );
  }
  return (
    <DropdownMenuPrimitive.Label id={id} class={classes}>
      {children}
    </DropdownMenuPrimitive.Label>
  );
}

export function DropdownGroup({
  heading,
  inset,
  class: className,
  children,
}: {
  heading: string;
  inset?: DropdownItemInset;
  class?: string;
  children?: ComponentChildren;
}) {
  const ctx = useMenuCtx();
  const id = useId();
  const title = (
    <DropdownLabel variant="heading" inset={inset} id={id}>
      {heading}
    </DropdownLabel>
  );
  if (ctx.mode === "sheet") {
    return (
      <div role="group" aria-labelledby={id} class={className}>
        {title}
        {children}
      </div>
    );
  }
  return (
    <DropdownMenuPrimitive.Group aria-labelledby={id} class={className}>
      {title}
      {children}
    </DropdownMenuPrimitive.Group>
  );
}

type RootProps = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  sheetOn?: MenuSheetOn;
  children?: ComponentChildren;
};

export function DropdownRoot({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  modal = true,
  sheetOn = "phone",
  children,
}: RootProps) {
  const layout = useLayout();
  const formFor = (openingPointer: string | undefined) => menuFormFor(layout, openingPointer, sheetOn);
  const trigger = useRef<HTMLElement>(null);
  const returnsFocus = useRef(true);
  const opener = useRef<string | undefined>(undefined);
  const [handingOff, setHandingOff] = useState(false);
  const [internal, setInternal] = useState(defaultOpen);
  const controlled = openProp !== undefined;
  const open = controlled ? !!openProp : internal;
  const held = useRef<{ open: boolean; form: MenuForm }>({ open: false, form: "menu" });
  if (open && !held.current.open) {
    held.current.form = formFor(opener.current);
    opener.current = undefined;
  }
  held.current.open = open;
  const mode = held.current.form;
  const opening = (next: boolean) => {
    if (next) {
      returnsFocus.current = true;
      setHandingOff(false);
    }
  };
  const handOff = useCallback(() => {
    returnsFocus.current = false;
    setHandingOff(true);
  }, []);
  const setOpen = useCallback(
    (next: boolean) => {
      opening(next);
      if (!controlled) {
        setInternal(next);
      }
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );
  return (
    <ModeContext.Provider
      value={{ mode, formFor, open, setOpen, trigger, opener, returnsFocus, modal, handingOff, handOff }}
    >
      <DropdownMenuPrimitive.Root
        open={open && mode === "menu"}
        onOpenChange={setOpen}
        modal={modal}
      >
        {children}
      </DropdownMenuPrimitive.Root>
    </ModeContext.Provider>
  );
}

export const useDropdownForm = () => {
  const { mode, open, setOpen } = useMenuCtx();
  return { form: mode, open, setOpen };
};

export function DropdownTrigger({
  asChild,
  children,
}: {
  asChild?: boolean;
  children?: ComponentChildren;
}) {
  const ctx = useMenuCtx();
  const opensOnClick = (pointer: string | undefined) => touchPointer(pointer) || ctx.formFor(pointer) === "sheet";
  return (
    <DropdownMenuPrimitive.Trigger
      asChild={asChild}
      ref={ctx.trigger}
      aria-expanded={ctx.open}
      data-state={ctx.open ? "open" : "closed"}
      onPointerDown={(event: PointerEvent) => {
        ctx.opener.current = !ctx.open && event.button === 0 ? event.pointerType : undefined;
        if (!ctx.open && opensOnClick(ctx.opener.current)) {
          event.preventDefault();
        }
      }}
      onPointerCancel={() => {
        ctx.opener.current = undefined;
      }}
      onKeyDown={() => {
        ctx.opener.current = undefined;
      }}
      onClick={(event: MouseEvent) => {
        if (ctx.open) {
          return;
        }
        const clickPointer = (event as Partial<PointerEvent>).pointerType;
        if (event.detail === 0) {
          ctx.opener.current = touchPointer(clickPointer) ? clickPointer : undefined;
          ctx.setOpen(true);
        } else if (ctx.opener.current !== undefined && opensOnClick(ctx.opener.current)) {
          ctx.setOpen(true);
        }
      }}
    >
      {children}
    </DropdownMenuPrimitive.Trigger>
  );
}

export const dropdownContentVariants = cva(
  [
    "z-50 min-w-[120px] max-w-[calc(100vw-24px)] max-h-[var(--radix-dropdown-menu-content-available-height)]",
    "overflow-y-auto overscroll-contain [scrollbar-gutter:auto]",
    "border border-solid border-edge bg-popup p-1.5 text-ink",
    "origin-[--radix-dropdown-menu-content-transform-origin]",
    "motion-safe:data-[state=open]:anim-menu-in motion-safe:data-[state=closed]:anim-menu-out",
  ],
  {
    variants: {
      elevation: {
        floating: "rounded-card shadow-float",
        library: "rounded-card shadow-menu",
        toolbar: "rounded-toolbar-menu shadow-toolbar-menu",
      },
    },
    defaultVariants: { elevation: "floating" },
  },
);

export type DropdownContentElevation = NonNullable<
  VariantProps<typeof dropdownContentVariants>["elevation"]
>;

const EDGE_GAP = 12;
const ROW = 44;

const leastHeight = (menu: HTMLElement | null) => {
  if (!menu) {
    return ROW + 12;
  }
  const style = getComputedStyle(menu);
  const chrome = ["paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"].reduce(
    (sum, side) => sum + (parseFloat(style[side as keyof CSSStyleDeclaration] as string) || 0),
    0,
  );
  const row = menu.querySelector('[role^="menuitem"]')?.getBoundingClientRect().height || ROW;
  return chrome + row;
};

const clearOf = (
  line: number,
  trigger: HTMLElement | null,
  menu: HTMLElement | null,
  sideOffset: number,
  edge: number,
) => {
  const top = Math.max(edge, line);
  const placed = (bottom: number, offset: number) => ({
    padding: { top, bottom, left: edge, right: edge },
    offset,
  });
  if (!trigger) {
    return placed(edge, sideOffset);
  }
  const least = leastHeight(menu);
  const at = trigger.getBoundingClientRect();
  const under = window.innerHeight - at.bottom - least;
  if (under - sideOffset >= edge || at.top - sideOffset - top >= least) {
    return placed(edge, sideOffset);
  }
  if (under - sideOffset >= KEEP_CLEAR_MARGIN) {
    return placed(under - sideOffset, sideOffset);
  }
  return placed(KEEP_CLEAR_MARGIN, Math.min(sideOffset, Math.max(KEEP_CLEAR_MARGIN, under - KEEP_CLEAR_MARGIN)));
};

type MenuAttributes = Omit<JSX.HTMLAttributes<HTMLDivElement>, "class" | "align"> & {
  [attribute: `data-${string}`]: string | undefined;
};

export type DropdownOpensAt = "chosen" | "top";

const FIRST_ENTRY = '[role^="menuitem"]:not([disabled]):not([data-disabled])';
const CHOSEN_ENTRY = '[role="menuitemradio"][aria-checked="true"]:not([disabled]):not([data-disabled])';

const openingEntry = (content: HTMLElement, opensAt: DropdownOpensAt) =>
  (opensAt === "chosen" ? content.querySelector<HTMLElement>(CHOSEN_ENTRY) : null) ??
  content.querySelector<HTMLElement>(FIRST_ENTRY);

function SheetMenu({
  open,
  setOpen,
  trigger,
  returnsFocus,
  owner,
  keepClear,
  opensAt,
  onCloseAutoFocus,
  class: className,
  children,
  ...rest
}: {
  opensAt: DropdownOpensAt;
  open: boolean;
  setOpen: (open: boolean) => void;
  trigger: RefObject<HTMLElement>;
  returnsFocus: MutableRef<boolean>;
  owner: (element: HTMLElement | null) => void;
  keepClear?: KeepClear;
  onCloseAutoFocus?: (event: Event) => void;
  class?: string;
  children?: ComponentChildren;
} & MenuAttributes) {
  const menu = useRef<HTMLElement | null>(null);
  const first = useMemo(
    () => ({
      get current() {
        return (
          menu.current?.querySelector<HTMLElement>(
            opensAt === "top" ? FIRST_ENTRY : CHOSEN_ENTRY,
          ) ?? null
        );
      },
    }),
    [opensAt],
  );
  return (
    <Sheet
      open={open}
      onOpenChange={setOpen}
      flush
      elevation="menu"
      width="menu"
      keepClear={keepClear}
      initialFocus={first}
      onCloseAutoFocus={onCloseAutoFocus}
      returnFocus={() =>
        returnsFocus.current
          ? trigger.current
          : (document.activeElement as HTMLElement | null)
      }
    >
      <DialogTitle class="sr-only">Menu</DialogTitle>
      <div
        {...rest}
        ref={(element: HTMLDivElement | null) => {
          menu.current = element;
          owner(element);
        }}
        role="menu"
        class={cn("overflow-y-auto overscroll-contain p-1.5", className, "w-full max-w-none")}
      >
        {children}
      </div>
    </Sheet>
  );
}

export function DropdownContent({
  class: className,
  sideOffset = 6,
  edgeGap = EDGE_GAP,
  align = "end",
  side,
  keepClear,
  elevation,
  opensAt = "chosen",
  onCloseAutoFocus,
  onFocus,
  children,
  ...rest
}: {
  class?: string;
  elevation?: DropdownContentElevation;
  opensAt?: DropdownOpensAt;
  sideOffset?: number;
  edgeGap?: number;
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
  keepClear?: KeepClear;
  onCloseAutoFocus?: (event: Event) => void;
  children?: ComponentChildren;
} & MenuAttributes) {
  const ctx = useMenuCtx();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const menuRef = useMemo(() => ({ current: menu }), [menu]);
  const entered = useRef(false);
  const leftOutside = useRef(false);
  if (!ctx.open) {
    entered.current = false;
  }
  const owner = (element: HTMLElement | null) => {
    if (element) {
      registerFocusReturn(element, () => ctx.trigger.current);
      if (keepClear && element !== menu) {
        setMenu(element);
      }
    }
  };
  const clear = useClearLine(
    keepClear,
    ctx.mode === "menu" && ctx.open,
    (line) => clearOf(line, ctx.trigger.current, menu, sideOffset, edgeGap),
    menuRef,
  );
  if (ctx.handingOff) {
    return null;
  }
  if (ctx.mode === "sheet") {
    return (
      <SheetMenu
        open={ctx.open}
        setOpen={ctx.setOpen}
        trigger={ctx.trigger}
        returnsFocus={ctx.returnsFocus}
        owner={owner}
        keepClear={keepClear}
        opensAt={opensAt}
        onCloseAutoFocus={onCloseAutoFocus}
        onFocus={onFocus}
        class={className}
        {...rest}
      >
        {children}
      </SheetMenu>
    );
  }
  return (
    <DropdownMenuPrimitive.Portal container={portalContainer()}>
      <DropdownMenuPrimitive.Content
        ref={owner}
        sideOffset={clear?.offset ?? sideOffset}
        align={align}
        side={side}
        collisionPadding={clear?.padding ?? edgeGap}
        class={cn(
          dropdownContentVariants({ elevation }),
          className,
        )}
        onInteractOutside={(event: CustomEvent<{ originalEvent: PointerEvent }>) => {
          const { type, button, ctrlKey, pointerType } = event.detail.originalEvent;
          if (!ctx.modal || button === 2 || (button === 0 && ctrlKey)) {
            leftOutside.current = true;
          } else if (type === "pointerdown" && touchPointer(pointerType)) {
            swallowTap(event.detail.originalEvent);
          }
        }}
        onCloseAutoFocus={(event: Event) => {
          const outside = leftOutside.current;
          leftOutside.current = false;
          if (!ctx.returnsFocus.current) {
            event.preventDefault();
          }
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented) {
            return;
          }
          event.preventDefault();
          const target = ctx.trigger.current;
          if (!outside && target?.isConnected) {
            focusAsInput(target);
          }
        }}
        onEntryFocus={(event: Event) => event.preventDefault()}
        onFocus={(event: FocusEvent) => {
          onFocus?.(event as JSX.TargetedFocusEvent<HTMLDivElement>);
          const first = !entered.current;
          entered.current = true;
          const content = event.currentTarget as HTMLElement;
          if (event.target === content && ((first && opensAt === "top") || lastInputWasKeyboard())) {
            const entry = openingEntry(content, opensAt);
            if (entry) {
              focusAsInput(entry);
            }
          }
        }}
        {...rest}
      >
        {children}
      </DropdownMenuPrimitive.Content>
    </DropdownMenuPrimitive.Portal>
  );
}

export const dropdownItemVariants = cva(
  [
    "relative control-overlay rounded-control",
    "flex min-h-11 w-full cursor-pointer flex-row items-center gap-3 py-2.5",
    "text-[13px] text-ink select-none text-left [overflow-wrap:anywhere] [&_svg]:size-[18px]",
    "disabled:pointer-events-none disabled:opacity-40",
    "data-[disabled]:pointer-events-none data-[disabled]:opacity-40",
  ],
  {
    variants: {
      inset: {
        default: "px-3",
        narrow: "px-2.5",
      },
    },
    defaultVariants: { inset: "default" },
  },
);

export type DropdownItemInset = NonNullable<
  VariantProps<typeof dropdownItemVariants>["inset"]
>;

type ItemAttributes = Omit<
  JSX.HTMLAttributes<HTMLElement>,
  "class" | "ref" | "value" | "checked" | "disabled" | "onChange" | "onSelect"
>;

type SharedItemProps = ItemAttributes & {
  class: string;
  disabled?: boolean;
};

function SheetRow({
  role,
  checked,
  returnFocus = true,
  onSelect,
  onClick,
  children,
  ...shared
}: SharedItemProps & {
  role: "menuitem" | "menuitemcheckbox" | "menuitemradio";
  checked?: boolean;
  returnFocus?: boolean;
  onSelect: (event: Event) => void;
  children?: ComponentChildren;
}) {
  const ctx = useMenuCtx();
  return (
    <button
      {...shared}
      type="button"
      role={role}
      aria-checked={checked}
      data-state={checked === undefined ? undefined : checked ? "checked" : "unchecked"}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) {
          return;
        }
        const select = new Event("select", { cancelable: true });
        if (!returnFocus) {
          flushSync(ctx.handOff);
        }
        onSelect(select);
        if (!select.defaultPrevented) {
          ctx.setOpen(false);
        }
      }}
    >
      {children}
    </button>
  );
}

export function DropdownItem({
  class: className,
  inset,
  children,
  disabled,
  returnFocus = true,
  onSelect,
  ...rest
}: {
  class?: string;
  inset?: DropdownItemInset;
  children?: ComponentChildren;
  disabled?: boolean;
  returnFocus?: boolean;
  // workaround(preact): preact's DOM `onSelect` (text selection) typing conflicts with Radix's item onSelect, so the prop is redeclared (seen with preact 10.29.2)
  onSelect?: (event: Event) => void;
} & ItemAttributes) {
  const ctx = useMenuCtx();
  const shared: SharedItemProps = { class: cn(dropdownItemVariants({ inset }), className), disabled, ...rest };
  if (ctx.mode === "sheet") {
    return (
      <SheetRow {...shared} role="menuitem" returnFocus={returnFocus} onSelect={(event) => onSelect?.(event)}>
        {children}
      </SheetRow>
    );
  }
  return (
    <DropdownMenuPrimitive.Item
      {...shared}
      onSelect={(event: Event) => {
        if (!returnFocus) {
          ctx.handOff();
        }
        onSelect?.(event);
      }}
    >
      {children}
    </DropdownMenuPrimitive.Item>
  );
}

export function DropdownCheckboxItem({
  class: className,
  inset,
  checked,
  disabled,
  onCheckedChange,
  onSelect,
  children,
  ...rest
}: {
  class?: string;
  inset?: DropdownItemInset;
  checked?: boolean;
  disabled?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  onSelect?: (event: Event) => void;
  children?: ComponentChildren;
} & ItemAttributes) {
  const ctx = useMenuCtx();
  const shared: SharedItemProps = { class: cn(dropdownItemVariants({ inset }), className), disabled, ...rest };
  if (ctx.mode === "sheet") {
    return (
      <SheetRow
        {...shared}
        role="menuitemcheckbox"
        checked={!!checked}
        onSelect={(event) => {
          onSelect?.(event);
          onCheckedChange?.(!checked);
        }}
      >
        {children}
      </SheetRow>
    );
  }
  return (
    <DropdownMenuPrimitive.CheckboxItem
      {...shared}
      checked={checked}
      onCheckedChange={onCheckedChange}
      onSelect={onSelect}
    >
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  );
}

type RadioCtx = {
  value?: string;
  onValueChange?: (value: string) => void;
};
const RadioContext = createContext<RadioCtx>({});

export function DropdownRadioGroup({
  value,
  onValueChange,
  label,
  class: className,
  children,
}: {
  value?: string;
  onValueChange?: (value: string) => void;
  label?: string;
  class?: string;
  children?: ComponentChildren;
}) {
  const ctx = useMenuCtx();
  return (
    <RadioContext.Provider value={{ value, onValueChange }}>
      {ctx.mode === "sheet" ? (
        <div role="group" aria-label={label} class={className}>
          {children}
        </div>
      ) : (
        <DropdownMenuPrimitive.RadioGroup
          value={value}
          onValueChange={onValueChange}
          aria-label={label}
          class={className}
        >
          {children}
        </DropdownMenuPrimitive.RadioGroup>
      )}
    </RadioContext.Provider>
  );
}

export const dropdownRadioItemVariants = cva(
  [
    "group",
    "[&>[data-radio-indicator]]:size-4 [&>[data-radio-indicator]]:shrink-0",
    "[&>[data-radio-indicator]]:text-accent [&>[data-radio-indicator]]:invisible",
    "data-[state=checked]:[&>[data-radio-indicator]]:visible",
  ],
  {
    variants: {
      indicator: {
        start: "",
        end: "[&>[data-radio-indicator]]:order-last [&>[data-radio-indicator]]:ml-auto",
      },
      size: {
        default: "",
        small: "text-[13px] font-normal",
      },
      chosenWeight: {
        semibold: "",
        normal: "",
      },
    },
    compoundVariants: [{ size: "default", chosenWeight: "semibold", class: "data-[state=checked]:font-semibold" }],
    defaultVariants: { indicator: "start", size: "default", chosenWeight: "semibold" },
  },
);

export function DropdownItemText({
  hint,
  children,
}: {
  hint?: ComponentChildren;
  children?: ComponentChildren;
}) {
  if (hint === undefined) {
    return <>{children}</>;
  }
  return (
    <span class="flex min-w-0 flex-col gap-0.5" data-dropdown-item-text>
      <span>{children}</span>
      <small class="max-w-[200px] text-[11px]/[1.4] font-normal whitespace-normal text-muted">{hint}</small>
    </span>
  );
}

export type DropdownRadioItemIndicator = NonNullable<
  VariantProps<typeof dropdownRadioItemVariants>["indicator"]
>;

export type DropdownRadioItemSize = NonNullable<
  VariantProps<typeof dropdownRadioItemVariants>["size"]
>;

export type DropdownRadioItemChosenWeight = NonNullable<
  VariantProps<typeof dropdownRadioItemVariants>["chosenWeight"]
>;

function RadioIndicator() {
  return <CheckIcon data-radio-indicator="" />;
}

export function DropdownRadioItem({
  value,
  indicator,
  size,
  chosenWeight,
  inset,
  disabled,
  class: className,
  children,
  ...rest
}: {
  value: string;
  inset?: DropdownItemInset;
  indicator?: DropdownRadioItemIndicator;
  size?: DropdownRadioItemSize;
  chosenWeight?: DropdownRadioItemChosenWeight;
  disabled?: boolean;
  class?: string;
  children?: ComponentChildren;
} & ItemAttributes) {
  const ctx = useMenuCtx();
  const radio = useContext(RadioContext);
  const shared: SharedItemProps = {
    class: cn(dropdownItemVariants({ inset }), dropdownRadioItemVariants({ indicator, size, chosenWeight }), className),
    disabled,
    ...rest,
  };
  if (ctx.mode === "sheet") {
    return (
      <SheetRow
        {...shared}
        role="menuitemradio"
        checked={radio.value === value}
        onSelect={() => radio.onValueChange?.(value)}
      >
        <RadioIndicator />
        {children}
      </SheetRow>
    );
  }
  return (
    <DropdownMenuPrimitive.RadioItem {...shared} value={value}>
      <RadioIndicator />
      {children}
    </DropdownMenuPrimitive.RadioItem>
  );
}
