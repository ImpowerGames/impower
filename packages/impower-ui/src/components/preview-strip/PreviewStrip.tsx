import { cva, type VariantProps } from "class-variance-authority";
import { createContext, type ComponentChildren, type JSX } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { cn } from "../../utils/cn";
import { useToastLayer } from "../../utils/toastLayer";
import { FileIcon, PencilIcon, SoundIcon } from "../icon/icons.generated";
import PlayButton from "../play-button/PlayButton";

export const previewStripVariants = cva(
  "@container relative flex w-full flex-none border-b border-edge bg-preview-strip text-ink",
  {
    variants: {
      size: {
        phone: "h-[var(--preview-strip-height)]",
        tablet: "h-[var(--preview-strip-tablet-height)]",
      },
    },
    defaultVariants: { size: "phone" },
  },
);

const FullContext = createContext(false);

export const usePreviewStripFull = () => useContext(FullContext);

const CLOSING_LIMIT_MS = 1000;

const EXIT_ANIMATION = "fade-out";

const PICTURE_HEIGHT = { phone: "h-[72px]", tablet: "h-[83px]" } as const;

export type PreviewStripSize = keyof typeof PICTURE_HEIGHT;

export const previewStripStatusVariants = cva(
  [
    "-mx-2 box-border flex w-max max-w-full cursor-pointer gap-1.5",
    "rounded-[10px/15px] border-x-4 border-solid border-transparent bg-transparent bg-clip-padding px-1",
    "text-left text-[11px]/[1.4] [&_svg]:size-4 [&_svg]:flex-none",
    "hover:bg-tint focus-visible:outline-2 focus-visible:outline-accent",
  ],
  {
    variants: {
      tone: {
        error: "text-error",
        warning: "text-warning",
        info: "text-muted",
      },
      rows: {
        one: "-my-[11px] min-h-11 items-center border-y-[9px] py-0.5",
        first: "-mt-[13px] mb-0 h-[31px] min-h-0 items-end border-y-0 pt-0 pb-px",
        second: "mt-0 -mb-[13px] h-[31px] min-h-0 items-start border-y-0 pt-px pb-0",
      },
    },
    defaultVariants: { tone: "warning", rows: "one" },
  },
);

export type PreviewStripTone = NonNullable<
  VariantProps<typeof previewStripStatusVariants>["tone"]
>;

export interface PreviewStripStatus {
  key: string;
  tone: PreviewStripTone;
  icon: ComponentChildren;
  text: string;
  label?: string;
  onPress: () => void;
}

const PICTURE_ICONS = { file: FileIcon, pencil: PencilIcon, sound: SoundIcon };
export type PreviewStripSymbol = keyof typeof PICTURE_ICONS;

export type PreviewStripProps = {
  label: string;
  words: string;
  symbol?: PreviewStripSymbol;
  statuses?: PreviewStripStatus[];
  picture?: ComponentChildren;
  pictureLabel?: string;
  expanded?: boolean;
  onCollapse?: () => void;
  onCollapsed?: () => void;
  onOpen?: () => void;
  openLabel?: string;
  onPlay?: () => void;
  playDisabled?: boolean;
  size?: PreviewStripSize;
  docked?: boolean;
  class?: string;
} & Omit<JSX.HTMLAttributes<HTMLElement>, "label" | "class">;

const WORDS_CLAMP = {
  phone: ["line-clamp-2", "line-clamp-2", "line-clamp-1"],
  tablet: ["line-clamp-3", "line-clamp-2", "line-clamp-2"],
} as const;

export default function PreviewStrip({
  label,
  words,
  symbol,
  statuses = [],
  picture,
  pictureLabel = "Game preview",
  expanded = false,
  onCollapse,
  onCollapsed,
  onOpen,
  openLabel = "Open the full preview",
  onPlay,
  playDisabled = false,
  size = "phone",
  docked = false,
  class: className,
  ...rest
}: PreviewStripProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const playRef = useRef<HTMLButtonElement | null>(null);
  const focusPlayRef = useRef(false);
  const open = expanded && !docked;
  const PictureIcon = symbol ? PICTURE_ICONS[symbol] : undefined;
  const [, setSettled] = useState(0);
  const closingRef = useRef(false);
  const closedRef = useRef(false);
  const wasOpenRef = useRef(open);
  if (open) {
    closingRef.current = false;
    closedRef.current = false;
  } else if (wasOpenRef.current) {
    closingRef.current = true;
  }
  wasOpenRef.current = open;
  const closing = closingRef.current;
  const full = open || closing;
  const collapsedRef = useRef(onCollapsed);
  collapsedRef.current = onCollapsed;
  const finishClosing = useRef(() => {
    if (!closingRef.current) {
      return;
    }
    closingRef.current = false;
    closedRef.current = true;
    setSettled((n) => n + 1);
  }).current;
  const collapseRef = useRef(onCollapse);
  collapseRef.current = onCollapse;
  const expandedRef = useRef(open);
  expandedRef.current = open;
  const toastLayer = useToastLayer(open);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    const onCancel = (event: Event) => {
      event.preventDefault();
      collapseRef.current?.();
    };
    const onClose = () => {
      if (expandedRef.current) {
        collapseRef.current?.();
      }
    };
    dialog.addEventListener("cancel", onCancel);
    dialog.addEventListener("close", onClose);
    return () => {
      dialog.removeEventListener("cancel", onCancel);
      dialog.removeEventListener("close", onClose);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!closing || !dialog) {
      return;
    }
    const onEnd = (event: AnimationEvent) => {
      if (
        event.target === dialog &&
        !event.pseudoElement &&
        event.animationName === EXIT_ANIMATION
      ) {
        finishClosing();
      }
    };
    dialog.addEventListener("animationend", onEnd);
    dialog.addEventListener("animationcancel", onEnd);
    const frame = requestAnimationFrame(() => {
      const exiting = dialog
        .getAnimations?.()
        .some(
          (animation) =>
            animation.playState === "running" &&
            (animation as CSSAnimation).animationName === EXIT_ANIMATION &&
            !(animation.effect as KeyframeEffect | null)?.pseudoElement,
        );
      if (!exiting) {
        finishClosing();
      }
    });
    const fallback = setTimeout(finishClosing, CLOSING_LIMIT_MS);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(fallback);
      dialog.removeEventListener("animationend", onEnd);
      dialog.removeEventListener("animationcancel", onEnd);
    };
  }, [closing]);

  useEffect(
    () => () => {
      if (closingRef.current || closedRef.current) {
        closingRef.current = false;
        closedRef.current = false;
        collapsedRef.current?.();
      }
    },
    [],
  );

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (full && !dialog.open) {
      dialog.showModal();
    } else if (!full && dialog.open) {
      const active = document.activeElement;
      const hadFocus = !active || active === document.body || dialog.contains(active);
      dialog.close();
      // workaround(chromium): a dialog leaving the top layer keeps no layout boxes for its contents until it is displayed again (seen with Chrome 124.0.6367.219)
      dialog.style.display = "none";
      void dialog.offsetHeight;
      dialog.style.removeProperty("display");
      focusPlayRef.current = hadFocus;
    }
    if (!full && closedRef.current) {
      closedRef.current = false;
      collapsedRef.current?.();
    }
  }, [full]);

  useEffect(() => {
    if (full) {
      focusPlayRef.current = false;
      return;
    }
    if (!focusPlayRef.current) {
      return;
    }
    if (!playDisabled) {
      focusPlayRef.current = false;
      playRef.current?.focus({ preventScroll: true });
      return;
    }
    const cancel = () => {
      focusPlayRef.current = false;
    };
    document.addEventListener("pointerdown", cancel, true);
    document.addEventListener("keydown", cancel, true);
    return () => {
      document.removeEventListener("pointerdown", cancel, true);
      document.removeEventListener("keydown", cancel, true);
    };
  }, [full, playDisabled]);

  const shown = statuses.slice(0, 2);

  return (
    <section
      aria-label={docked ? undefined : "Preview"}
      data-preview-strip=""
      data-docked={docked ? "" : undefined}
      data-symbol={symbol}
      class={cn(
        docked
          ? "relative flex h-full min-h-0 w-full flex-col"
          : previewStripVariants({ size }),
        className,
      )}
      {...rest}
    >
      <div
        class={
          docked
            ? "flex h-full min-h-0 w-full flex-col"
            : "flex h-full w-full min-w-0 items-center gap-3 py-[9px] pr-[max(20px,env(safe-area-inset-right))] pl-3 @max-[380px]:gap-[9px] @max-[380px]:pl-[11px]"
        }
      >
        <div
          data-preview-strip-picture=""
          class={
            docked
              ? "relative min-h-0 w-full flex-1"
              : cn(
                  "relative w-[98px] flex-none overflow-hidden rounded-[7px] border border-solid border-edge bg-stage @max-[380px]:w-[88px]",
                  PICTURE_HEIGHT[size],
                )
          }
        >
          <dialog
            ref={dialogRef}
            data-portal-host=""
            data-expanded={open ? "" : undefined}
            aria-label={pictureLabel}
            inert={!open && !docked}
            class={cn(
              "m-0 block max-h-none max-w-none overflow-hidden border-0 p-0 text-ink backdrop:bg-stage",
              docked
                ? "relative h-full w-full bg-transparent"
                : full
                  ? cn(
                      "fixed inset-0 h-full w-full bg-preview-mat",
                      open
                        ? "motion-safe:anim-scrim-in motion-safe:backdrop:anim-scrim-in"
                        : "motion-safe:anim-scrim-out motion-safe:backdrop:anim-scrim-out motion-reduce:invisible motion-reduce:backdrop:invisible",
                    )
                  : "pointer-events-none absolute top-0 left-0 h-[600%] w-[600%] origin-top-left scale-[0.1666667] bg-stage",
            )}
          >
            <FullContext.Provider value={full}>{picture}</FullContext.Provider>
            <div ref={toastLayer} data-toast-layer class="contents" />
          </dialog>
          {PictureIcon && !docked ? (
            <span
              aria-hidden="true"
              data-preview-strip-symbol={symbol}
              class="absolute inset-0 flex items-center justify-center bg-panel text-accent [&_svg]:size-[30px]"
            >
              <PictureIcon />
            </span>
          ) : null}
          {onOpen && !open && !docked ? (
            <button
              type="button"
              aria-label={openLabel}
              data-preview-strip-open=""
              class="absolute inset-0 m-0 cursor-pointer rounded-[7px] border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-accent"
              onClick={() => onOpen()}
            />
          ) : null}
        </div>
        {docked ? null : (
          <div
            data-preview-strip-copy=""
            class={cn(
              "flex min-w-0 flex-1 flex-col items-start",
              shown.length > 1 && "self-start",
            )}
          >
            <b
              class={cn(
                "block w-full [--fade:20px] fade-edge text-[10px]/[1.4] font-bold tracking-[0.06em] text-ink",
                shown.length > 1 ? "mb-0" : "mb-[2px]",
              )}
            >
              {label}
            </b>
            <p
              class={cn(
                "w-full text-[12px]/[1.4] break-words text-muted",
                WORDS_CLAMP[size][shown.length],
              )}
            >
              {words}
            </p>
            {shown.map((status, index) => (
              <button
                key={status.key}
                type="button"
                aria-label={status.label}
                title={status.label ?? status.text}
                data-preview-strip-status={status.key}
                class={previewStripStatusVariants({
                  tone: status.tone,
                  rows: shown.length < 2 ? "one" : index === 0 ? "first" : "second",
                })}
                onClick={status.onPress}
              >
                {status.icon}
                <span class="min-w-0 truncate">{status.text}</span>
              </button>
            ))}
          </div>
        )}
        {docked ? null : (
          <PlayButton
            ref={playRef}
            name="from this line"
            size="strip"
            ring="accent"
            disabled={playDisabled}
            onClick={onPlay}
          />
        )}
      </div>
    </section>
  );
}
