import {
  ClearIcon,
  CopyIcon,
  DownloadIcon,
  ErrorIcon,
  FilterChip,
  FixMenu,
  InfoIcon,
  MESSAGE_ENTRY_ROW_HEIGHT,
  MessageEntry,
  type MessageEntryFit,
  PANEL_CARD_HEIGHT,
  PanelCardAction,
  PanelCardHead,
  PanelCardNote,
  PanelCardRow,
  UndoIcon,
  VirtualList,
  WarningIcon,
} from "@impower/impower-ui/components";
import { isCommandAction } from "@impower/codemirror-vscode-lsp-client/src/diagnostics";
import { useComputed } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import {
  CARD_TITLE,
  CONSOLE_SEVERITIES,
  consoleLocation,
  countBySeverity,
  filterChip,
  fixChoiceOf,
  headCount,
  isChoiceLive,
  lineLink,
  panelRows,
  PLAYED_PREFIX,
  playedMessages,
  SCRIPT_PREFIX,
  type ConsoleSeverity,
  type DiagnosticFixAction,
  type PanelRow,
  type PlayedEntry,
  type Problem,
} from "../../workspace/problems/problemEntries";
import problems from "../../workspace/problems/ProblemsStore";
import { isFixing, keepFocusAfterFix, problemSignature } from "./fixFocus";
import {
  DebugRowView,
  debugRowHeight,
  debugRowKey,
  useDebugRows,
  type DebugRow,
} from "./debugCards";

export const PROBLEMS_PANEL_ID = "problems-panel";

const SCRIPT_CARD_HEAD = `button[aria-expanded][aria-label^="${CARD_TITLE.script}"]`;

const CLOSE_DIALOG = '[aria-label="Close dialog"]';

export const PANEL_LABEL = "Problems and playback messages";

const GLYPHS: Record<ConsoleSeverity, typeof ErrorIcon> = {
  error: ErrorIcon,
  warning: WarningIcon,
  info: InfoIcon,
};

const HEADING_HEIGHT = 32;

export type PanelItem = PanelRow | { kind: "debug"; row: DebugRow };

export const panelItemHeight = (row: PanelItem) => {
  switch (row.kind) {
    case "debug":
      return debugRowHeight(row.row);
    case "head":
      return PANEL_CARD_HEIGHT.head;
    case "end":
      return PANEL_CARD_HEIGHT.end;
    case "heading":
      return HEADING_HEIGHT;
    case "empty":
      return PANEL_CARD_HEIGHT.note;
    case "problem":
      return row.problem.message
        ? MESSAGE_ENTRY_ROW_HEIGHT.message
        : MESSAGE_ENTRY_ROW_HEIGHT.plain;
    case "played":
      return row.entry.title && row.entry.message
        ? MESSAGE_ENTRY_ROW_HEIGHT.message
        : MESSAGE_ENTRY_ROW_HEIGHT.plain;
  }
};

export const panelItemKey = (row: PanelItem) => {
  switch (row.kind) {
    case "debug":
      return debugRowKey(row.row);
    case "head":
    case "end":
    case "empty":
      return `${row.kind}:${row.card}`;
    case "heading":
      return `heading:${row.path}`;
    case "problem":
      return `problem:${row.problem.key}`;
    case "played":
      return `played:${row.entry.id}`;
  }
};

const playedTime = (time: number) => ({
  label: new Date(time).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }),
  dateTime: new Date(time).toISOString(),
});

function chooseFix(
  row: HTMLElement | null,
  problem: Problem,
  action: DiagnosticFixAction,
) {
  const panel = row?.closest<HTMLElement>(`#${PROBLEMS_PANEL_ID}`);
  const root = panel ?? row?.closest<HTMLElement>('[role="dialog"]');
  if (root && !isCommandAction(action)) {
    keepFocusAfterFix(root, problem, () =>
      root.querySelector<HTMLElement>(panel ? SCRIPT_CARD_HEAD : CLOSE_DIALOG),
    );
  }
  void problems.applyFix(fixChoiceOf(problem, action));
}

function ProblemRow({ problem, fit }: { problem: Problem; fit: MessageEntryFit }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      data-problem-entry={problemSignature(problem)}
      data-problem-key={problem.key}
      class="contents"
    >
      <MessageEntry
        fit={fit}
        rule="faint"
        severity={problem.severity}
        prefix={SCRIPT_PREFIX[problem.severity]}
        title={problem.title}
        message={problem.message}
        location={lineLink(problem.line)}
        locationLabel={`Open ${problem.script} at line ${problem.line}`}
        onJump={() =>
          void problems.jump({
            uri: problem.uri,
            line: problem.line,
            character: problem.range.start.character,
          })
        }
        actions={
          problem.actions.length ? (
            <FixMenu
              busy={isFixing(problem, problems.fixing.value)}
              size="compact"
              class="min-h-8 pointer-coarse:min-h-11"
              actions={problem.actions}
              onChoose={(action) => chooseFix(ref.current, problem, action)}
            />
          ) : undefined
        }
      />
    </div>
  );
}

const GO_BACK_LABEL = "Go back to this choice";

function PlayedRow({
  entry,
  played,
  fit,
}: {
  entry: PlayedEntry;
  played: readonly PlayedEntry[];
  fit: MessageEntryFit;
}) {
  const location = consoleLocation(entry);
  const run = useComputed(() => problems.run.value).value;
  const held = useComputed(() => problems.heldChoices.value).value;
  const goBack =
    entry.checkpoint != null && isChoiceLive(entry, played, run, held)
      ? () => void problems.goBackToChoice(entry.checkpoint!)
      : undefined;
  return (
    <MessageEntry
      fit={fit}
      rule="faint"
      severity={entry.severity}
      prefix={PLAYED_PREFIX[entry.severity]}
      title={entry.title ?? entry.message}
      message={entry.title ? entry.message : undefined}
      location={location || undefined}
      locationLabel={location ? `Open ${location}` : undefined}
      onJump={
        entry.uri
          ? () =>
              void problems.jump({
                uri: entry.uri!,
                line: entry.line ?? 1,
                character: entry.character,
              })
          : undefined
      }
      time={playedTime(entry.time)}
      onActivate={goBack}
      actions={
        goBack ? (
          <PanelCardAction
            label={GO_BACK_LABEL}
            icon={<UndoIcon />}
            class="pointer-coarse:size-11"
            onClick={goBack}
          />
        ) : undefined
      }
    />
  );
}

function PlayedActions() {
  const played = useComputed(() => problems.played.value.length).value;
  const visible = useComputed(() => problems.visiblePlayed.value.length).value;
  return (
    <>
      <PanelCardAction
        label="Clear the played messages"
        icon={<ClearIcon />}
        disabled={!played}
        onClick={() => problems.clearPlayed()}
      />
      <PanelCardAction
        label="Copy the played messages"
        icon={<CopyIcon />}
        disabled={!visible}
        onClick={() => void problems.copyPlayed()}
      />
      <PanelCardAction
        label="Save the played messages as a text file"
        icon={<DownloadIcon />}
        disabled={!visible}
        onClick={() => problems.savePlayed()}
      />
    </>
  );
}

export function PanelItemView({
  row,
  all,
  played,
  fit = "row",
}: {
  row: PanelItem;
  all: readonly Problem[];
  played: readonly PlayedEntry[];
  fit?: MessageEntryFit;
}) {
  const open = problems.cards.value;
  switch (row.kind) {
    case "debug":
      return <DebugRowView row={row.row} />;
    case "head":
      return (
        <PanelCardHead
          title={CARD_TITLE[row.card]}
          count={headCount(row.card === "script" ? all : playedMessages(played))}
          open={open[row.card]}
          onOpenChange={(next) => problems.setCardOpen(row.card, next)}
          actions={row.card === "played" ? <PlayedActions /> : undefined}
        />
      );
    case "end":
      return <PanelCardRow part="end" />;
    case "heading": {
      const heading = (
        <h3 class="m-0 flex items-baseline gap-2 px-2 pt-3 pb-1 text-[12px]/[1.4] font-semibold text-ink">
          <span class="flex-none">{row.script}</span>
          <small class="min-w-0 flex-1 text-[11px] font-normal text-muted [--fade:24px] fade-edge">
            {row.path}
          </small>
        </h3>
      );
      return row.card ? <PanelCardRow part="body">{heading}</PanelCardRow> : heading;
    }
    case "empty":
      return <PanelCardNote>{row.text}</PanelCardNote>;
    case "problem":
      return row.card ? (
        <PanelCardRow part="body">
          <ProblemRow problem={row.problem} fit={fit} />
        </PanelCardRow>
      ) : (
        <ProblemRow problem={row.problem} fit={fit} />
      );
    case "played":
      return (
        <PanelCardRow part="body">
          <PlayedRow entry={row.entry} played={played} fit={fit} />
        </PanelCardRow>
      );
  }
}

export default function ProblemsPanel() {
  const all = useComputed(() => problems.problems.value).value;
  const played = useComputed(() => problems.played.value).value;
  const shown = useComputed(() => problems.shown.value).value;
  const cards = useComputed(() => problems.cards.value).value;
  const reveal = useComputed(() => problems.reveal.value).value;

  useEffect(
    () => () => {
      problems.reveal.value = null;
    },
    [],
  );

  const debugRows = useDebugRows(cards);
  const rows = useMemo<PanelItem[]>(
    () => [
      ...panelRows({ problems: all, played, shown, open: cards }),
      ...debugRows.map((row) => ({ kind: "debug" as const, row })),
    ],
    [all, played, shown, cards, debugRows],
  );
  const counts = useMemo(
    () => countBySeverity([...all, ...playedMessages(played)]),
    [all, played],
  );
  const revealIndex = useMemo(() => {
    if (!reveal) {
      return undefined;
    }
    if (reveal.card === "script") {
      return 0;
    }
    let last = -1;
    rows.forEach((row, index) => {
      if (row.kind === "played" || (row.kind === "head" && row.card === "played") || (row.kind === "end" && row.card === "played")) {
        last = index;
      }
    });
    return last;
  }, [reveal, rows]);

  return (
    <section
      id={PROBLEMS_PANEL_ID}
      aria-label={PANEL_LABEL}
      class="flex h-full min-h-0 flex-col"
    >
      <div
        role="group"
        aria-label="Show or hide each kind"
        class="flex flex-none items-center gap-0.5 border-t border-solid border-edge px-2.5 py-1"
      >
        {CONSOLE_SEVERITIES.map((severity) => {
          const chip = filterChip(severity, counts[severity], shown[severity]);
          const Glyph = GLYPHS[severity];
          return (
            <FilterChip
              key={severity}
              tone={severity}
              icon={<Glyph />}
              pressed={shown[severity]}
              aria-label={chip.label}
              title={chip.title}
              onPressedChange={(next) => problems.setShown(severity, next)}
            >
              {chip.text}
            </FilterChip>
          );
        })}
      </div>
      <VirtualList
        size="compact"
        label={PANEL_LABEL}
        class="min-h-0 flex-1 pr-gutter-2.5 pl-2.5"
        items={rows}
        getKey={panelItemKey}
        itemHeight={panelItemHeight}
        revealIndex={revealIndex}
        revealRequest={reveal?.serial}
        keepRevealedUntilScroll
        renderItem={(row) => <PanelItemView row={row} all={all} played={played} />}
      />
    </section>
  );
}
