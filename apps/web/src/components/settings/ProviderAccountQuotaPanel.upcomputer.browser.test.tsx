import { ProviderDriverKind, type ServerProviderUsageLimits } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ProviderAccountQuotaPanel } from "./ProviderAccountQuotaPanel";

const antigravity = ProviderDriverKind.make("antigravity");

const verificationRequiredLimits: ServerProviderUsageLimits = {
  checkedAt: "2026-10-09T12:00:00.000Z",
  windows: [],
  unavailable: {
    reason: "probeFailed",
    verificationRequired: true,
    message: "Verify your account to continue.",
    actionUrl: "https://accounts.google.com/verify",
    actionLabel: "Verify account",
  },
};

const restoredLimits: ServerProviderUsageLimits = {
  checkedAt: "2026-10-09T12:01:00.000Z",
  windows: [
    {
      id: "gemini-5h",
      kind: "session",
      label: "Gemini · 5-hour",
      usedPercent: 15,
    },
  ],
};

describe("ProviderAccountQuotaPanel verification flow", () => {
  it("rechecks on button click and auto-rechecks once on window focus return after opening the verification link", async () => {
    const onRecheck = vi.fn();
    using _open = vi.spyOn(window, "open").mockReturnValue(null);

    await using screen = await render(
      <ProviderAccountQuotaPanel
        driver={antigravity}
        usageLimits={verificationRequiredLimits}
        now={Date.parse("2026-10-09T12:00:30.000Z")}
        accountEmail="billobong0666@gmail.com"
        onRecheckVerification={onRecheck}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "I've verified, re-check" }));
    expect(onRecheck).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Verify account" }));
    expect(_open).toHaveBeenCalledWith(
      "https://accounts.google.com/verify",
      "_blank",
      "noopener,noreferrer",
    );
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(
        "After finishing verification in your browser, return here to check automatically or click Re-check.",
      );

    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    expect(onRecheck).toHaveBeenCalledTimes(2);

    // Subsequent focus events do not re-trigger once consumed.
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    expect(onRecheck).toHaveBeenCalledTimes(2);
  });

  it("shows checking, still-required, and dismissible verified states clearly", async () => {
    const onDismiss = vi.fn();

    await using screen = await render(
      <ProviderAccountQuotaPanel
        driver={antigravity}
        usageLimits={verificationRequiredLimits}
        now={Date.parse("2026-10-09T12:00:30.000Z")}
        accountEmail="billobong0666@gmail.com"
        isRefreshing
        onRecheckVerification={() => {}}
      />,
    );

    await expect
      .element(screen.getByRole("button", { name: "Checking verification…" }))
      .toBeDisabled();
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("Checking verification status with Google. This may take a few seconds…");

    await screen.rerender(
      <ProviderAccountQuotaPanel
        driver={antigravity}
        usageLimits={verificationRequiredLimits}
        now={Date.parse("2026-10-09T12:00:30.000Z")}
        accountEmail="billobong0666@gmail.com"
        verificationOutcome="still_required"
        onRecheckVerification={() => {}}
      />,
    );
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(
        "Just checked: Google still requires verification. Make sure your browser is signed in to billobong0666@gmail.com, or try again shortly.",
      );

    await screen.rerender(
      <ProviderAccountQuotaPanel
        driver={antigravity}
        usageLimits={restoredLimits}
        now={Date.parse("2026-10-09T12:01:30.000Z")}
        accountEmail="billobong0666@gmail.com"
        verificationOutcome="verified"
        onDismissVerifiedNotice={onDismiss}
      />,
    );
    await expect
      .element(screen.getByText("Account verification succeeded. Quota limits are restored."))
      .toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss verification notice" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
