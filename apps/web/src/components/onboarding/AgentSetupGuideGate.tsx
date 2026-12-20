import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";

import { analyzeAgentReadiness, shouldPromptAgentSetup } from "../../onboarding/usableAgents.logic";
import { serverEnvironment } from "../../state/server";
import { toastManager } from "../ui/toast";

const CHECK_SETTLE_WAIT_MS = 5_000;
const AgentSetupGuideDialog = lazy(() => import("./AgentSetupGuideModal"));

/**
 * Monitors the primary environment's provider readiness on launch (both first run and every
 * subsequent launch). Whenever zero usable agents exist after initial checks settle, opens
 * a non-blocking setup guide so the user can import local accounts, install missing CLIs,
 * or sign in to existing CLIs immediately.
 */
export function AgentSetupGuideGate({
  environmentId,
  enabled,
  hostedStatic,
  blockingOverlayOpen = false,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly enabled: boolean;
  readonly hostedStatic: boolean;
  readonly blockingOverlayOpen?: boolean;
}) {
  const pathname = useLocation({ select: (location) => location.pathname });
  const [dismissedForSession, setDismissedForSession] = useState(false);
  const [waitOver, setWaitOver] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- caps initial check wait so a hung provider probe never suppresses setup guidance
  useEffect(() => {
    if (environmentId === null || !enabled || hostedStatic) return;
    const timer = window.setTimeout(() => setWaitOver(true), CHECK_SETTLE_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [enabled, environmentId, hostedStatic]);

  if (environmentId === null || !enabled || hostedStatic) {
    return null;
  }

  return (
    <AgentSetupGuideGateInner
      environmentId={environmentId}
      pathname={pathname}
      waitOver={waitOver}
      dismissedForSession={dismissedForSession}
      blockingOverlayOpen={blockingOverlayOpen}
      onDismiss={() => setDismissedForSession(true)}
    />
  );
}

function AgentSetupGuideGateInner({
  environmentId,
  pathname,
  waitOver,
  dismissedForSession,
  blockingOverlayOpen,
  onDismiss,
}: {
  readonly environmentId: EnvironmentId;
  readonly pathname: string;
  readonly waitOver: boolean;
  readonly dismissedForSession: boolean;
  readonly blockingOverlayOpen: boolean;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const readiness = analyzeAgentReadiness({
    providers,
    settings: serverConfig?.settings,
    managedPolicy: serverConfig?.managedPolicy,
  });

  const open = shouldPromptAgentSetup({
    enabled: true,
    hostedStatic: false,
    pathname,
    providersLoaded: providers !== undefined,
    checking: readiness.checking,
    waitOver,
    hasUsableAgent: readiness.hasUsableAgent,
    dismissedForSession,
    blockingOverlayOpen,
  });

  const wasOpenRef = useRef(false);
  const notifyReady = useEffectEvent(() => {
    toastManager.add({
      type: "success",
      title: gt("Coding agent ready"),
      description: gt("Your agent is connected and ready to use."),
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- celebrates once an agent becomes ready while the setup guide was open
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      return;
    }
    if (wasOpenRef.current && readiness.hasUsableAgent) {
      wasOpenRef.current = false;
      notifyReady();
    }
  }, [open, readiness.hasUsableAgent]);

  if (!open || serverConfig === null) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <AgentSetupGuideDialog
        environmentId={environmentId}
        providers={providers ?? []}
        serverConfig={serverConfig}
        readiness={readiness}
        onDismiss={onDismiss}
      />
    </Suspense>
  );
}
