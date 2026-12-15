import {
  BugIcon,
  Button,
  buttonVariants,
  CloseIcon,
  ComputerIcon,
  DropdownContent,
  DropdownItem,
  DropdownLabel,
  DropdownRoot,
  DropdownSeparator,
  DropdownTrigger,
  HelpIcon,
  MenuIcon,
  PencilIcon,
} from "@impower/impower-ui/components";
import { useCoarsePointer } from "@impower/impower-ui/layout";
import { useComputed } from "@preact/signals";
import { useRef } from "preact/hooks";
import workspace from "../../workspace/WorkspaceStore";
import { localSaveLabel } from "../../workspace/saveStatus";
import { RENAME_PROJECT, renameProject } from "./naming";
import { withWindow } from "./workspaceWindow";

export const REPORT_BUG_URL =
  "https://github.com/ImpowerGames/impower/issues/new";

export type AppMenuProps = {
  trigger?: "rail" | "bar";
};

export default function AppMenu({ trigger = "rail" }: AppMenuProps) {
  const open = useComputed(
    () => !!workspace.state.value.screen?.appMenuOpen,
  ).value;
  const label = localSaveLabel(workspace.signals.storageStatus.value);
  const openingGuide = useRef(false);
  const renaming = useRef(false);
  const coarse = useCoarsePointer();
  const setOpen = (next: boolean) =>
    void withWindow((win) => win.setAppMenuOpen(next));

  return (
    <DropdownRoot open={open} onOpenChange={setOpen}>
      <DropdownTrigger asChild>
        {trigger === "bar" ? (
          <Button
            variant="quiet"
            size="icon"
            aria-label="App menu"
            title="App menu"
            class="text-ink"
          >
            <MenuIcon />
          </Button>
        ) : (
          <Button
            variant="quiet"
            class="h-11 w-full justify-start gap-[9px] px-[7px] py-0 text-[13px] font-normal text-muted group-data-[sidebar=collapsed]/sidebar:w-11 group-data-[sidebar=collapsed]/sidebar:justify-center group-data-[sidebar=collapsed]/sidebar:px-0"
          >
            <span class="flex size-7 flex-none items-center justify-center rounded-control border border-edge bg-panel [&_svg]:size-[17px]!">
              <ComputerIcon />
            </span>
            <span class="[--fade:20px] fade-edge group-data-[sidebar=collapsed]/sidebar:sr-only">
              {label}
            </span>
          </Button>
        )}
      </DropdownTrigger>
      <DropdownContent
        side={trigger === "bar" ? "bottom" : "top"}
        align={trigger === "bar" ? "end" : "start"}
        sideOffset={trigger === "bar" ? 6 : 20}
        onCloseAutoFocus={(event) => {
          if (openingGuide.current) {
            openingGuide.current = false;
            event.preventDefault();
          }
          if (renaming.current) {
            renaming.current = false;
            event.preventDefault();
            renameProject();
          }
        }}
        class="w-[280px]"
      >
        <DropdownLabel class="flex flex-row items-center gap-1 py-0 pr-0">
          <span class="min-w-0 flex-1 [--fade:20px] fade-edge text-[15px]/[1.3] font-semibold">
            {label}
          </span>
          <DropdownItem
            aria-label="Close app menu"
            class={buttonVariants({ size: "icon", class: "min-h-0 flex-none p-0" })}
            onSelect={() => setOpen(false)}
          >
            <CloseIcon />
          </DropdownItem>
        </DropdownLabel>
        {coarse && (
          <>
            <DropdownItem
              onSelect={() => {
                renaming.current = true;
              }}
            >
              <PencilIcon />
              {RENAME_PROJECT}
            </DropdownItem>
            <DropdownSeparator />
          </>
        )}
        <DropdownItem
          onSelect={() => {
            openingGuide.current = true;
            void withWindow((win) => win.openSparkdownGuide());
          }}
        >
          <HelpIcon />
          {"Help & guide"}
        </DropdownItem>
        <DropdownItem
          onSelect={() =>
            window.open(REPORT_BUG_URL, "_blank", "noopener,noreferrer")
          }
        >
          <BugIcon />
          Report a bug
        </DropdownItem>
      </DropdownContent>
    </DropdownRoot>
  );
}
