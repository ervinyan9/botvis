import type { EnvironmentId } from "@t3tools/contracts";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

import {
  dispatchCommandPalette,
  useCommandPaletteMount,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import { disarmDraftMoveIntoAddedProject } from "../composerContextRow/draftIntoAddedProject";
import { ComposerHandleContext } from "../composerHandleContext";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { ThreadContextDragGhost } from "./chat/ThreadContextDragGhost";
import type { CommandPaletteReturnContext } from "./CommandPalette.logic";
import { CommandDialog } from "./ui/command";

const CommandPaletteDialog = lazy(() =>
  import("./CommandPaletteDialog").then((module) => ({ default: module.CommandPaletteDialog })),
);
const DirectoryScanDialog = lazy(() =>
  import("../projectManagement/DirectoryScanDialog").then((module) => ({
    default: module.DirectoryScanDialog,
  })),
);

export function CommandPalette({ children }: { children: ReactNode }) {
  useCommandPaletteMount();
  const state = useCommandPaletteStore();
  const [hasOpened, setHasOpened] = useState(state.open);
  if (state.open && !hasOpened) setHasOpened(true);
  const [directoryScanTarget, setDirectoryScanTarget] = useState<{
    readonly environmentId: EnvironmentId;
    readonly environmentLabel: string | null;
  } | null>(null);
  const setOpen = (open: boolean) => dispatchCommandPalette({ _tag: "SetOpen", open });
  const openChildSearch = (mode: "files" | "content", context: CommandPaletteReturnContext) =>
    dispatchCommandPalette({ _tag: "OpenChildSearch", mode, context });
  // UpComputer: a draft move armed for an add from this palette ends when it closes.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disarms a module-level intent when the palette closes
  useEffect(() => {
    if (!state.open) disarmDraftMoveIntoAddedProject();
  }, [state.open]);
  const composerHandleRef = useRef<ChatComposerHandle | null>(null);

  return (
    <ComposerHandleContext value={composerHandleRef}>
      <ThreadContextDragGhost />
      <CommandDialog
        open={state.open}
        onOpenChange={(open, eventDetails) => {
          if (!open && eventDetails.reason === "escape-key" && state.mode !== "command") {
            eventDetails.cancel();
            dispatchCommandPalette({ _tag: "BackToCommand" });
            return;
          }
          setOpen(open);
        }}
      >
        <div className="contents" inert={state.open}>
          {children}
        </div>
        {hasOpened ? (
          <Suspense fallback={null}>
            <CommandPaletteDialog
              mode={state.mode}
              session={state.session}
              openIntent={state.openIntent}
              setOpen={setOpen}
              openChildSearch={openChildSearch}
              onOpenDirectoryScan={setDirectoryScanTarget}
              initialContext={state.restoredSearch}
            />
          </Suspense>
        ) : null}
      </CommandDialog>
      {directoryScanTarget !== null ? (
        <Suspense fallback={null}>
          <DirectoryScanDialog
            open
            onOpenChange={(open) => {
              if (!open) setDirectoryScanTarget(null);
            }}
            environmentId={directoryScanTarget.environmentId}
            environmentLabel={directoryScanTarget.environmentLabel}
          />
        </Suspense>
      ) : null}
    </ComposerHandleContext>
  );
}
