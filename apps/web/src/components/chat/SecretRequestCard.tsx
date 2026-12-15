import * as DateTime from "effect/DateTime";
import { pipe } from "effect/Function";
import {
  formatUtcDateInput,
  resolveSecretExpirationChoice,
  SECRET_REQUEST_DEFAULT_PLACEHOLDER,
  secretRequestAnswerInput,
  secretRequestDisplay,
  secretRequestFailureMessage,
  secretRequestLink,
  secretRequestPrivacyNote,
  secretRequestReference,
  secretRequestSources,
  type SecretExpirationMode,
  type SecretRequestItem,
  type SecretRequestReply,
  type SecretRequestSource,
} from "@t3tools/client-runtime/secret-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  SecretProviderId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { msg, T, useMessages, Var } from "gt-react";
import {
  CalendarClockIcon,
  CheckIcon,
  ExternalLinkIcon,
  LockIcon,
  MinusIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";

import { isSecretsFeatureEnabled } from "../../env";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SecretSourceSelect } from "../settings/SecretSourceInput";
import { WorkLogRow } from "./WorkLog";

export function SecretRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SecretRequestItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
}) {
  const { item } = props;
  const messages = useMessages();
  const display = secretRequestDisplay(item, props.visibility, messages);
  if (display.kind === "answered" || display.kind === "pending-elsewhere") {
    const Icon =
      display.kind === "pending-elsewhere"
        ? LockIcon
        : display.outcome === "saved"
          ? CheckIcon
          : MinusIcon;
    return (
      <WorkLogRow
        data-v2-item-type={item.type}
        icon={<Icon className="size-3.5 text-icon-muted" aria-hidden />}
        label={
          <>
            {item.label} · {display.label}
          </>
        }
      />
    );
  }
  return <PendingSecretRequestForm environmentId={props.environmentId} item={item} />;
}

const NO_SOURCES: ReadonlyArray<SecretRequestSource> = [];

function useSecretRequestSources(environmentId: EnvironmentId) {
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const messages = useMessages();
  return isSecretsFeatureEnabled
    ? secretRequestSources(config, config?.settings.secretProviders ?? {}, messages)
    : NO_SOURCES;
}

const EXPIRATION_DAY_PRESETS = [7, 30, 90, 365] as const;

function defaultExpirationDateInput(): string {
  return formatUtcDateInput(
    DateTime.toEpochMillis(DateTime.nowUnsafe()) + 30 * 24 * 60 * 60 * 1000,
  );
}

function PendingSecretRequestForm(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SecretRequestItem;
}) {
  const { item } = props;
  const messages = useMessages();
  const inputId = useId();
  const errorId = useId();
  const privacyId = useId();
  const answer = useAtomCommand(serverEnvironment.answerSecretRequest, {
    label: "answer secret request",
    // The failure cause holds the request; keep it out of the console.
    reportFailure: false,
    reportDefect: false,
  });
  const sources = useSecretRequestSources(props.environmentId);
  const [sourceId, setSourceId] = useState<SecretProviderId | null>(null);
  const source = sources.find((candidate) => candidate.id === sourceId) ?? null;
  const [secret, setSecret] = useState("");
  const [reference, setReference] = useState("");
  const [expirationMode, setExpirationMode] = useState<SecretExpirationMode>("never");
  const [expirationDays, setExpirationDays] = useState("90");
  const [expirationDate, setExpirationDate] = useState(defaultExpirationDateInput);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Enter and click can both submit before a render.
  const inFlight = useRef(false);

  const send = async (reply: SecretRequestReply) => {
    const input = secretRequestAnswerInput(item, reply);
    if (input === null || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const result = await answer({ environmentId: props.environmentId, input }).finally(() => {
      inFlight.current = false;
      setSubmitting(false);
    });
    if (result._tag === "Success") {
      setSecret("");
      setReference("");
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      pipe(
        squashAtomCommandFailure(result),
        (failure) => secretRequestFailureMessage(failure, messages),
        setError,
      );
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const expiry = resolveSecretExpirationChoice({
      mode: expirationMode,
      days: expirationDays,
      date: expirationDate,
    });
    if (!expiry.ok) {
      setError(
        expiry.reason === "invalid_days"
          ? messages(msg("Enter a valid number of days (1 to 36500)."))
          : messages(msg("Choose a valid expiration date.")),
      );
      return;
    }
    if (source === null) {
      void send({ type: "save", secret, expiresAt: expiry.expiresAt });
    } else if (secretRequestReference(source, reference) === undefined) {
      setError(source.invalidReferenceMessage);
    } else {
      void send({ type: "reference", source, reference, expiresAt: expiry.expiresAt });
    }
  };
  const draft = source === null ? secret : reference;
  const link = secretRequestLink(item);
  const describedBy = error !== null ? `${privacyId} ${errorId}` : privacyId;
  const daysPreview =
    expirationMode === "days"
      ? resolveSecretExpirationChoice({
          mode: "days",
          days: expirationDays,
          date: expirationDate,
        })
      : null;

  return (
    <form
      data-v2-item-type={item.type}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4"
      onSubmit={onSubmit}
      autoComplete="off"
      // On click, not pointerdown: the mousedown that follows a pointerdown
      // moves focus back off the input. A click that ends a text selection
      // leaves it alone so the reason can still be copied.
      onClick={(event) => {
        if (!(event.target instanceof Element)) return;
        if (event.target.closest("input, button, a, select, [data-secret-expiry-controls]")) return;
        if (window.getSelection()?.isCollapsed === false) return;
        document.getElementById(inputId)?.focus();
      }}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={inputId} className="text-sm font-medium text-foreground">
          {item.label}
        </label>
        {item.reason.trim() ? (
          <p className="text-sm wrap-anywhere text-muted-foreground">{item.reason}</p>
        ) : null}
      </div>
      {link !== null ? (
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <Button
            variant="outline"
            size="sm"
            render={<a href={link.href} target="_blank" rel="noopener noreferrer" />}
          >
            <T>
              Open <Var>{link.host}</Var>
            </T>
            <ExternalLinkIcon aria-hidden />
          </Button>
          {/* A link found in the reason is already shown there. */}
          {item.url !== undefined ? (
            <p className="font-mono text-xs wrap-anywhere text-muted-foreground">{item.url}</p>
          ) : null}
        </div>
      ) : null}
      <div className="flex min-w-0 items-center gap-2">
        {sources.length > 0 ? (
          <SecretSourceSelect
            value={source?.id ?? null}
            sources={sources}
            label={item.label}
            disabled={submitting}
            onValueChange={(next) => {
              setSourceId(next);
              setError(null);
            }}
          />
        ) : null}
        <div className="min-w-0 flex-1">
          {source === null ? (
            <Input
              id={inputId}
              // A CSS-masked text field still exposes its value to screen readers.
              type="password"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              placeholder={item.placeholder ?? messages(SECRET_REQUEST_DEFAULT_PLACEHOLDER)}
              value={secret}
              disabled={submitting}
              aria-invalid={error !== null || undefined}
              aria-describedby={describedBy}
              onChange={(event) => setSecret(event.currentTarget.value)}
            />
          ) : (
            <Input
              id={inputId}
              font="mono"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={source.referencePlaceholder}
              value={reference}
              disabled={submitting}
              aria-invalid={error !== null || undefined}
              aria-describedby={describedBy}
              onChange={(event) => {
                setReference(event.currentTarget.value);
                setError(null);
              }}
            />
          )}
        </div>
        <Button type="submit" disabled={submitting || draft.trim().length === 0}>
          <T>Save securely</T>
        </Button>
      </div>
      <div
        data-secret-expiry-controls=""
        className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
      >
        <span className="inline-flex items-center gap-1 font-medium text-foreground/80">
          <CalendarClockIcon className="size-3.5 shrink-0" aria-hidden />
          <T>Validity</T>
        </span>
        <div
          role="group"
          aria-label={messages(msg("Secret validity"))}
          className="inline-flex items-center rounded-md border border-border/70 bg-background/70 p-0.5"
        >
          {(["never", "days", "date"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              disabled={submitting}
              aria-pressed={expirationMode === mode}
              onClick={() => {
                setExpirationMode(mode);
                setError(null);
              }}
              className={`rounded px-2 py-0.5 text-xs transition-colors ${
                expirationMode === mode
                  ? "bg-secondary font-medium text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {mode === "never" ? (
                <T>Never expires</T>
              ) : mode === "days" ? (
                <T>Expires in days</T>
              ) : (
                <T>Specific date</T>
              )}
            </button>
          ))}
        </div>
        {expirationMode === "days" ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              size="sm"
              type="number"
              inputMode="numeric"
              min={1}
              max={36500}
              step={1}
              disabled={submitting}
              aria-label={messages(msg("Expiration days"))}
              value={expirationDays}
              onChange={(event) => {
                setExpirationDays(event.currentTarget.value);
                setError(null);
              }}
              className="w-20"
            />
            <span>
              <T>days</T>
            </span>
            <div className="inline-flex items-center gap-1">
              {EXPIRATION_DAY_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setExpirationDays(String(preset));
                    setError(null);
                  }}
                  className={`rounded border px-1.5 py-0.5 text-2xs tabular-nums transition-colors ${
                    expirationDays === String(preset)
                      ? "border-foreground/30 bg-secondary text-foreground"
                      : "border-border/70 bg-background/50 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <T>
                    <Var>{preset}</Var>d
                  </T>
                </button>
              ))}
            </div>
            {daysPreview?.ok && daysPreview.expiresAt ? (
              <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                → {daysPreview.expiresAt.slice(0, 10)}
              </span>
            ) : null}
          </div>
        ) : null}
        {expirationMode === "date" ? (
          <Input
            size="sm"
            type="date"
            disabled={submitting}
            aria-label={messages(msg("Expiration date"))}
            value={expirationDate}
            onChange={(event) => {
              setExpirationDate(event.currentTarget.value);
              setError(null);
            }}
            className="w-40"
          />
        ) : null}
      </div>
      {error !== null ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p
          id={privacyId}
          className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
        >
          <ShieldCheckIcon className="size-3.5 shrink-0" aria-hidden />
          {secretRequestPrivacyNote(item, messages)}
        </p>
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          disabled={submitting}
          onClick={() => void send({ type: "decline" })}
        >
          <T>Decline</T>
        </Button>
      </div>
    </form>
  );
}
