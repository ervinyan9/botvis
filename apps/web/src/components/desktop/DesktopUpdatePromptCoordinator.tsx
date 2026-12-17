import { useGT } from "gt-react";
import { ArrowDownToLineIcon, ClockIcon, Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { useVisibleThreadShells } from "../../state/entities";
import { getDesktopUpdateReleaseUrl } from "../desktopUpdate.logic";
import { openDesktopUpdateReleaseNotes } from "../desktopUpdate.toast";
import { downloadLocalUpdate, installLocalUpdate } from "../sidebar/SidebarUpdatePill";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";
import {
  readUpdatePromptSnooze,
  resolveDesktopUpdatePrompt,
  shouldReportUserActivity,
  UPDATE_PROMPT_SNOOZE_MS,
  type UpdatePromptSnooze,
  writeUpdatePromptSnooze,
} from "./desktopUpdatePrompt.logic";

export function DesktopUpdatePromptCoordinator() {
  const gt = useGT();
  const state = useDesktopUpdateState();
  const threads = useVisibleThreadShells(true);
  const [snooze, setSnooze] = useState<UpdatePromptSnooze | null>(() => readUpdatePromptSnooze());
  const [promptCheckNowMs, setPromptCheckNowMs] = useState<number>(() => Date.now());
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [schedulingIdle, setSchedulingIdle] = useState(false);
  const lastActivityReportedRef = useRef<number | null>(null);

  const runningTaskCount = threads.filter((thread) => {
    const runtimeStatus = thread.runtime?.status;
    return (
      runtimeStatus === "preparing" ||
      runtimeStatus === "queued" ||
      runtimeStatus === "starting" ||
      runtimeStatus === "running" ||
      runtimeStatus === "waiting"
    );
  }).length;

  // Report throttled pointer/keyboard activity so the desktop updater knows when the user is idle.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to DOM interaction events to forward throttled idle heartbeats to desktop IPC
  useEffect(() => {
    const reportActivity = window.desktopBridge?.reportUserActivity;
    if (!reportActivity) return;

    const handleActivity = () => {
      const nowMs = Date.now();
      if (!shouldReportUserActivity(lastActivityReportedRef.current, nowMs)) return;
      lastActivityReportedRef.current = nowMs;
      void reportActivity().catch(() => undefined);
    };

    window.addEventListener("pointerdown", handleActivity, { passive: true });
    window.addEventListener("keydown", handleActivity, { passive: true });
    window.addEventListener("wheel", handleActivity, { passive: true });
    window.addEventListener("focus", handleActivity);
    return () => {
      window.removeEventListener("pointerdown", handleActivity);
      window.removeEventListener("keydown", handleActivity);
      window.removeEventListener("wheel", handleActivity);
      window.removeEventListener("focus", handleActivity);
    };
  }, []);

  const promptTarget = resolveDesktopUpdatePrompt({
    state,
    snooze,
    nowMs: promptCheckNowMs,
  });
  const targetVersion =
    promptTarget?.version ?? state?.downloadedVersion ?? state?.availableVersion ?? null;
  // Refresh the snooze evaluation timestamp whenever a snoozed update expires.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-evaluates snooze expiration against a timer when a snoozed update expires
  useEffect(() => {
    if (!snooze || snooze.version !== targetVersion) return;
    const delayMs = Math.max(0, snooze.untilMs - Date.now());
    const timer = window.setTimeout(() => {
      setPromptCheckNowMs(Date.now());
      setDismissedVersion((prev) => (prev === targetVersion ? null : prev));
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [targetVersion, snooze]);

  const isRemoteInstalling = Boolean(state?.installing);
  const isInstalling = installing || isRemoteInstalling;
  const open =
    promptTarget !== null &&
    (dismissedVersion !== promptTarget.version ||
      (promptTarget.mode === "install" && isInstalling));

  if (!open || !state || !promptTarget) {
    return null;
  }

  const promptVersion = promptTarget.version;
  const isInstallPrompt = promptTarget.mode === "install";
  const isFailedDownload = promptTarget.mode === "download" && promptTarget.failedDownload;
  const isBusy = isInstalling || downloading || schedulingIdle;
  const releaseNote = state.releaseNotes[0] ?? null;
  const releaseUrl = getDesktopUpdateReleaseUrl(promptVersion);
  const canScheduleIdle = typeof window.desktopBridge?.scheduleInstallWhenIdle === "function";

  const handleLater = () => {
    const nextSnooze = writeUpdatePromptSnooze(promptVersion);
    setPromptCheckNowMs(nextSnooze.untilMs - UPDATE_PROMPT_SNOOZE_MS);
    setSnooze(nextSnooze);
    setDismissedVersion(promptVersion);
  };

  const handleInstallWhenIdle = () => {
    const bridge = window.desktopBridge;
    if (!bridge?.scheduleInstallWhenIdle || isBusy) return;
    setSchedulingIdle(true);
    void bridge
      .scheduleInstallWhenIdle(true)
      .then(() => {
        setDismissedVersion(promptVersion);
        toastManager.add({
          type: "info",
          title: gt("Update scheduled"),
          description: gt(
            "Botvis {version} will install automatically once running tasks finish.",
            {
              version: promptVersion,
            },
          ),
        });
      })
      .finally(() => {
        setSchedulingIdle(false);
      });
  };

  const handleUpdateNow = () => {
    const bridge = window.desktopBridge;
    if (!bridge || isBusy) return;
    setInstalling(true);
    void installLocalUpdate(bridge, undefined, promptVersion)
      .then((ok) => {
        if (ok) {
          setDismissedVersion(promptVersion);
        }
      })
      .finally(() => {
        setInstalling(false);
      });
  };

  const handleDownloadNow = () => {
    const bridge = window.desktopBridge;
    if (!bridge || isBusy) return;
    setDownloading(true);
    void downloadLocalUpdate(bridge, { notifyDownloaded: false }).finally(() => {
      setDownloading(false);
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isBusy) {
          handleLater();
        }
      }}
    >
      <DialogPopup className="max-w-md" showCloseButton={!isBusy}>
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              {isInstallPrompt && isInstalling ? (
                <Loader2Icon className="size-4 animate-spin text-primary" />
              ) : (
                <ArrowDownToLineIcon className="size-4 text-primary" />
              )}
              <span>
                {isInstallPrompt
                  ? gt("Update {version} ready to install", { version: promptVersion })
                  : gt("Update available")}
              </span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {isInstallPrompt
              ? isInstalling
                ? gt("Installing update {version}… Botvis will restart automatically.", {
                    version: promptVersion,
                  })
                : gt("A new version of Botvis has been downloaded and verified.")
              : isFailedDownload
                ? (state.message ??
                  gt("Download failed for {version}. Click to retry.", {
                    version: promptVersion,
                  }))
                : gt("Update {version} ready to download", { version: promptVersion })}
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="space-y-3">
            {releaseNote && (releaseNote.intro || releaseNote.items.length > 0) ? (
              <div className="space-y-1.5 rounded-lg border border-border/70 bg-muted/25 p-3 text-xs">
                {releaseNote.intro ? (
                  <p className="text-foreground/90">{releaseNote.intro}</p>
                ) : null}
                {releaseNote.items.length > 0 ? (
                  <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                    {releaseNote.items.slice(0, 5).map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
                {releaseUrl ? (
                  <button
                    type="button"
                    className="pt-1 text-xs font-medium text-primary hover:underline"
                    onClick={() =>
                      void openDesktopUpdateReleaseNotes(window.desktopBridge, releaseUrl)
                    }
                  >
                    {gt("View full release notes")}
                  </button>
                ) : null}
              </div>
            ) : null}

            {isInstallPrompt && !isInstalling && runningTaskCount > 0 ? (
              <Alert variant="warning">
                <TriangleAlertIcon />
                <AlertDescription>
                  {gt(
                    "{count, plural, one {{count} task is currently running. Updating now will interrupt it, or you can install automatically when it finishes.} other {{count} tasks are currently running. Updating now will interrupt them, or you can install automatically when they finish.}}",
                    { count: runningTaskCount },
                  )}
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        </DialogPanel>

        <DialogFooter className="flex-wrap">
          <Button type="button" variant="outline" disabled={isBusy} onClick={handleLater}>
            {gt("Later")}
          </Button>
          {isInstallPrompt && !isInstalling && runningTaskCount > 0 && canScheduleIdle ? (
            <Button
              type="button"
              variant="secondary"
              disabled={isBusy}
              onClick={() => void handleInstallWhenIdle()}
            >
              <ClockIcon className="size-3.5" />
              {schedulingIdle ? gt("Scheduling…") : gt("Update when tasks finish")}
            </Button>
          ) : null}
          {isInstallPrompt ? (
            <Button type="button" disabled={isBusy} onClick={() => void handleUpdateNow()}>
              {isInstalling ? (
                <>
                  <Loader2Icon className="size-3.5 animate-spin" />
                  {gt("Updating…")}
                </>
              ) : (
                gt("Update now")
              )}
            </Button>
          ) : (
            <Button type="button" disabled={isBusy} onClick={() => void handleDownloadNow()}>
              {downloading ? gt("Downloading…") : gt("Download update")}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
