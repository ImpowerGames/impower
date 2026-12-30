import {
  cn,
  ListRow,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@impower/impower-ui/components";
import { useId, useRef, useState } from "preact/hooks";
import { LoadSave, type LoadSaveProps } from "../saves/SavesViews";
import { loadedStatus, notLoadedStatus } from "../saves/savesView";
import { RouteIconSvg } from "./RouteIcons";
import {
  STATUS_COLOURS,
  VALUE_FIELD_CLASS,
  VALUE_GROUP_HEAD_CLASS,
  VALUE_ROW_PLAYED_CLASS,
  VALUE_ROW_SET_CLASS,
  VALUE_SEARCH_CLASS,
  VALUE_SLOT_CLASS,
  VALUES_ACTION_CLASS,
  VALUES_FOOT_CLASS,
  VALUES_PANEL_CLASS,
  VALUES_STATUS_CLASS,
  ValueName,
  valueBadgeClass,
  valueInputClass,
  valuePlayedTagClass,
} from "./routeViewParts";
import {
  fieldChange,
  PLAYED_VALUES_NOT_SAVED,
  valueGroups,
  valuesPlayed,
  valuesSet,
  valuesStatus,
  valuesTabIcon,
  type StartingValuesViewState,
  type ValueRow,
} from "./startingValuesView";

export interface StartingValuesEvents {
  onSet: (key: string, value: string) => void;
  onClear: (key: string) => void;
  onForget: (key: string) => void;
  onForgetAll: () => void;
  onDraft: (key: string, text: string | null) => void;
  onResetAll: () => void;
  onSearch: (search: string) => void;
  onUndoLoad?: () => void;
  load?: LoadSaveProps;
}

export interface StartingValuesTabLabelProps {
  state: StartingValuesViewState;
}

export function StartingValuesTabLabel({ state }: StartingValuesTabLabelProps) {
  const icon = valuesTabIcon(state);
  return (
    <>
      <span
        class={cn("sv-tab-icon flex", STATUS_COLOURS[icon])}
        data-icon={icon}
      >
        <RouteIconSvg icon={icon} />
      </span>
      <span>Starting values</span>
      <span class="route-tab-count min-w-[1.6em] rounded-[6px] bg-(--swp-route-field-background-color) px-[5px] py-0 text-center tabular-nums">
        {valuesSet(state) + valuesPlayed(state)}
      </span>
    </>
  );
}

function ValueField({
  row,
  events,
}: {
  row: ValueRow;
  events: StartingValuesEvents;
}) {
  const id = useId();
  const played = row.played?.applies ? row.played : undefined;
  const kept = row.value ?? played?.value ?? "";
  const commit = (input: HTMLInputElement) => {
    if (played && !row.typed && input.value === kept) {
      return;
    }
    const change = fieldChange(
      {
        values: row.value !== undefined ? { [row.key]: row.value } : {},
        drafts: {},
        unsaved: {},
        search: "",
      },
      row.key,
      input.value,
      row.item,
    );
    if (change.kind === "set") {
      events.onDraft(row.key, null);
      events.onSet(row.key, change.value);
    } else if (change.kind === "clear") {
      events.onDraft(row.key, null);
      events.onClear(row.key);
    } else if (change.kind === "keep") {
      events.onDraft(row.key, null);
    }
  };
  const status = row.badge?.status;
  const unsetParameter = !row.set && !played && status === "warning" && !row.unresolved;
  return (
    <span
      class={`${VALUE_FIELD_CLASS} flex-[1.5_1.5_0%]`}
      data-status={status}
      data-set={row.set ? "" : undefined}
      data-played={played ? "" : undefined}
    >
      <input
        id={id}
        type="text"
        class={valueInputClass({ status, set: row.set, unset: unsetParameter, played: !!played })}
        title={played?.hover}
        spellcheck={false}
        autocomplete="off"
        aria-label={row.name}
        aria-invalid={status === "error" ? true : undefined}
        value={row.text}
        placeholder={row.unresolved ? "" : row.first}
        readOnly={row.unresolved}
        onInput={(e) => events.onDraft(row.key, e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commit(e.currentTarget);
          } else if (e.key === "Escape" && (row.typed || e.currentTarget.value !== kept)) {
            e.stopPropagation();
            events.onDraft(row.key, null);
          }
        }}
        onBlur={(e) => commit(e.currentTarget)}
      />
      {played ? (
        <label for={id} class={valuePlayedTagClass(!!row.badge)} title={played.hover}>
          played
        </label>
      ) : null}
      <span class={VALUE_SLOT_CLASS}>
        {row.badge ? (
          <StatusBadge badge={row.badge} />
        ) : null}
      </span>
    </span>
  );
}

function StatusBadge({ badge }: { badge: NonNullable<ValueRow["badge"]> }) {
  const { status, message } = badge;
  const [open, setOpen] = useState(false);
  const hovering = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        hovering.current = false;
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={trigger}
          type="button"
          class={valueBadgeClass(status)}
          data-status={status}
          aria-label={message}
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse" && !open) {
              hovering.current = true;
              setOpen(true);
            }
          }}
          onPointerLeave={() => {
            if (hovering.current) {
              hovering.current = false;
              setOpen(false);
            }
          }}
          onClick={(e) => {
            if (hovering.current) {
              hovering.current = false;
              e.preventDefault();
            }
          }}
        >
          <RouteIconSvg icon={status} size="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        data-impower-ui
        container={trigger.current?.closest<HTMLElement>("spark-web-player")}
        side="top"
        align="end"
        sideOffset={6}
        alignOffset={-4}
        aria-label={message}
        class="sv-badge-popup w-max max-w-[min(var(--popover-width),calc(100vw-24px))] flex-row items-start gap-1.5 px-2 py-1.5 text-[length:var(--list-row-compact-font-size)]/[1.4] [&>svg]:size-3.5 [&>svg]:flex-none"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <RouteIconSvg icon={status} />
        <span>{message}</span>
      </PopoverContent>
    </Popover>
  );
}

function ClearButton({
  row,
  events,
}: {
  row: ValueRow;
  events: StartingValuesEvents;
}) {
  const forgets = !!row.played?.applies;
  const shown = row.set || forgets;
  return (
    <button
      type="button"
      class="sv-clear size-[22px] cursor-pointer rounded-[3px] border-none bg-transparent p-0 text-muted pointer-fine:hover:bg-control-hover pointer-fine:hover:text-inherit"
      aria-label={`${forgets ? "Forget" : "Clear"} ${row.name}`}
      title={
        forgets
          ? "Forget"
          : row.played
            ? "Clear, and the played value applies again"
            : "Clear"
      }
      style={shown ? undefined : { visibility: "hidden" }}
      tabIndex={shown ? 0 : -1}
      onClick={() => (forgets ? events.onForget(row.key) : events.onClear(row.key))}
    >
      ×
    </button>
  );
}

export interface StartingValuesTabProps {
  state: StartingValuesViewState;
  events: StartingValuesEvents;
}

function ValuesFoot({ state, events }: StartingValuesTabProps) {
  return (
    <>
      <div class={VALUES_STATUS_CLASS} role="status">
        {state.playedNotSaved ? (
          PLAYED_VALUES_NOT_SAVED
        ) : state.loaded?.failed ? (
          notLoadedStatus(state.loaded.name)
        ) : state.loaded ? (
          <>
            <span class="min-w-0 overflow-hidden text-ellipsis">
              {loadedStatus(state.loaded.count, state.loaded.name)}
            </span>
            <button
              type="button"
              class="sv-undo flex-none cursor-pointer whitespace-nowrap rounded-[3px] border-none bg-transparent px-1.5 py-0 leading-[18px] text-accent font-semibold pointer-fine:hover:bg-control-hover"
              onClick={events.onUndoLoad}
            >
              Undo
            </button>
          </>
        ) : (
          valuesStatus(state)
        )}
      </div>
      <footer class={VALUES_FOOT_CLASS}>
        {events.load ? <LoadSave {...events.load} /> : null}
        {state.played ? (
          <button
            type="button"
            class={`sv-forget-played ${VALUES_ACTION_CLASS}`}
            onClick={events.onForgetAll}
          >
            Forget played values
          </button>
        ) : null}
        <button
          type="button"
          class={`sv-reset ${VALUES_ACTION_CLASS}`}
          disabled={Object.keys(state.values).length === 0 && !state.played}
          onClick={events.onResetAll}
        >
          Reset all
        </button>
      </footer>
    </>
  );
}

export function StartingValuesTab({ state, events }: StartingValuesTabProps) {
  const groups = valueGroups(state);
  return (
    <div class={VALUES_PANEL_CLASS}>
      <input
        type="search"
        class={VALUE_SEARCH_CLASS}
        placeholder="Search values"
        aria-label="Search values"
        value={state.search}
        onInput={(e) => events.onSearch(e.currentTarget.value)}
      />
      <div class="sv-groups">
        {groups.map((group) => (
          <section
            key={group.group}
            class="sv-group"
            data-group={group.group}
            aria-label={group.label}
          >
            <h3
              class={cn(
                VALUE_GROUP_HEAD_CLASS,
                group.group === "unresolved" ? "text-warning" : "text-muted",
              )}
            >
              <span>{group.label}</span>
              {group.note ? (
                <span class="sv-group-note font-normal tracking-normal normal-case">
                  {group.note}
                </span>
              ) : null}
            </h3>
            {group.rows.map((row) => (
              <div
                key={row.key}
                class={cn(
                  "sv-row relative",
                  row.set && !row.unresolved && VALUE_ROW_SET_CLASS,
                  row.played?.applies && VALUE_ROW_PLAYED_CLASS,
                )}
                data-impower-ui
                data-key={row.key}
                data-set={row.set && !row.unresolved ? "" : undefined}
                data-played={row.played?.applies ? "" : undefined}
                data-field={row.field ? "" : undefined}
                data-unresolved={row.unresolved ? "" : undefined}
              >
                <ListRow
                  size="compact"
                  overflow="self"
                  label={
                    <ValueName
                      name={row.name}
                      line={row.line}
                      field={!!row.field}
                      unresolved={!!row.unresolved}
                    />
                  }
                  trailing={<ValueField row={row} events={events} />}
                  actions={
                    <span class="sv-clear-slot flex w-(--control-size) flex-none items-center">
                      <ClearButton row={row} events={events} />
                    </span>
                  }
                />
              </div>
            ))}
          </section>
        ))}
      </div>
      <ValuesFoot state={state} events={events} />
    </div>
  );
}
