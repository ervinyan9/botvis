import { describe, expect, it } from "vite-plus/test";
import type {
  BotTemplate,
  BotvisAccountState,
  CloudBotStoreListing,
  CloudBotStoreVersion,
} from "@botvis/contracts";
import type { BotRosterItem } from "../api.ts";
import {
  buildStorePublishSuccessNotice,
  matchesPublisherFilter,
  partitionExportableBots,
  resolveEffectiveUserRole,
  resolveListingReviewDisplay,
  resolveStorePublishCapability,
  resolveTemplateProtectionMode,
  resolveTemplatePublisherType,
} from "./botStoreRoles.logic.ts";

function makeAccount(overrides: Partial<BotvisAccountState> = {}): BotvisAccountState {
  return {
    connected: true,
    authType: "desktop_oauth",
    webUrl: "https://botvis.dev",
    gatewayUrl: "https://gateway.botvis.dev",
    sessionId: "sess_1",
    expiresAt: null,
    user: { id: "u_1", name: "Tester", email: "t@example.com", avatarUrl: null, role: "user" },
    role: "user",
    developerApplication: null,
    developerApplyUrl: "https://botvis.dev/account",
    wallet: null,
    lastSyncedAt: null,
    lastError: null,
    rechargeUrl: "https://botvis.dev/credits",
    sessionsManageUrl: "https://botvis.dev/account",
    ...overrides,
  };
}

function makeListing(overrides: Partial<CloudBotStoreListing> = {}): CloudBotStoreListing {
  return {
    id: "lst_1",
    slug: "demo-pack",
    authorUserId: "u_1",
    authorName: "Dev Studio",
    name: "Demo Pack",
    customRoleLabel: "Worker",
    avatar: "sparkles",
    category: "general",
    kind: "single",
    description: "Demo",
    overview: "Demo",
    latestVersion: "1.0.0",
    status: "published",
    publisherType: "developer",
    protectionMode: "store_protected",
    templatePayload: {},
    installCount: 5,
    isOwner: true,
    createdAt: "2026-12-23T00:00:00.000Z",
    updatedAt: "2026-12-23T00:00:00.000Z",
    ...overrides,
  };
}

describe("botStoreRoles.logic (C2 + C3 + C4)", () => {
  it("resolves three-tier publish capabilities accurately while always preserving offline export", () => {
    const unsigned = resolveStorePublishCapability(null);
    expect(unsigned.canPublish).toBe(false);
    expect(unsigned.canExportOffline).toBe(true);
    expect(unsigned.mode).toBe("not_signed_in");

    const userCap = resolveStorePublishCapability(
      makeAccount({
        role: "user",
        developerApplication: {
          status: "rejected",
          reviewNote: "Need portfolio link",
        },
      }),
    );
    expect(userCap.canPublish).toBe(false);
    expect(userCap.canExportOffline).toBe(true);
    expect(userCap.mode).toBe("developer_role_required");
    expect(userCap.applyUrl).toBe("https://botvis.dev/account");
    expect(userCap.developerApplication?.reviewNote).toBe("Need portfolio link");

    const devCap = resolveStorePublishCapability(makeAccount({ role: "developer" }));
    expect(devCap.canPublish).toBe(true);
    expect(devCap.mode).toBe("review_required");
    expect(resolveEffectiveUserRole(makeAccount({ role: "developer" }))).toBe("developer");

    const adminCap = resolveStorePublishCapability(makeAccount({ role: "admin" }));
    expect(adminCap.canPublish).toBe(true);
    expect(adminCap.mode).toBe("official_direct");
  });

  it("partitions local_share bots from store_protected non-exportable bots", () => {
    const bots = [
      { id: "b1", name: "Local Bot", protectionMode: "local_share" },
      { id: "b2", name: "Protected Bot", protectionMode: "store_protected" },
      { id: "b3", name: "Legacy Local Bot" },
    ] as unknown as BotRosterItem[];

    const { exportable, protectedBots } = partitionExportableBots(bots);
    expect(exportable.map((b) => b.id)).toEqual(["b1", "b3"]);
    expect(protectedBots.map((b) => b.id)).toEqual(["b2"]);
  });

  it("computes review display state and role-specific publish notices", () => {
    const pendingListing = makeListing({
      status: "pending_review",
      reviewStatus: "pending_review",
    });
    expect(resolveListingReviewDisplay(pendingListing).status).toBe("pending_review");

    const rejectedListing = makeListing({
      status: "rejected",
      reviewStatus: "rejected",
      reviewNote: "Plagiarism risk detected",
    });
    const rej = resolveListingReviewDisplay(rejectedListing);
    expect(rej.status).toBe("rejected");
    expect(rej.reviewNote).toBe("Plagiarism risk detected");

    const liveWithPendingUpdate = makeListing({
      status: "published",
      latestVersion: "1.0.0",
      pendingVersion: "1.1.0",
      latestVersionReviewStatus: "pending_review",
    });
    const upd = resolveListingReviewDisplay(liveWithPendingUpdate);
    expect(upd.status).toBe("published");
    expect(upd.hasPendingUpdate).toBe(true);
    expect(upd.pendingVersion).toBe("1.1.0");

    const devNotice = buildStorePublishSuccessNotice({
      listing: liveWithPendingUpdate,
      version: { version: "1.1.0", reviewStatus: "pending_review" } as CloudBotStoreVersion,
      role: "developer",
      isUpdate: true,
      locale: "zh",
    });
    expect(devNotice).toContain("管理员审核");
    expect(devNotice).toContain("v1.0.0 不受影响");

    const adminNotice = buildStorePublishSuccessNotice({
      listing: makeListing({ publisherType: "official" }),
      role: "admin",
      isUpdate: false,
      locale: "zh",
    });
    expect(adminNotice).toContain("👑");
    expect(adminNotice).toContain("免审直发");
  });

  it("distinguishes Official vs Certified Developer badges and filters correctly", () => {
    const builtinOfficial = { source: "builtin" } as BotTemplate;
    const cloudOfficial = {
      source: "cloud",
      publisherType: "official",
      protectionMode: "store_protected",
    } as BotTemplate;
    const cloudDev = {
      source: "cloud",
      publisherType: "developer",
      protectionMode: "store_protected",
    } as BotTemplate;

    expect(resolveTemplatePublisherType(builtinOfficial)).toBe("official");
    expect(resolveTemplateProtectionMode(builtinOfficial)).toBe("local_share");
    expect(resolveTemplatePublisherType(cloudOfficial)).toBe("official");
    expect(resolveTemplateProtectionMode(cloudOfficial)).toBe("store_protected");
    expect(resolveTemplatePublisherType(cloudDev)).toBe("developer");

    expect(matchesPublisherFilter(builtinOfficial, "official")).toBe(true);
    expect(matchesPublisherFilter(cloudDev, "official")).toBe(false);
    expect(matchesPublisherFilter(cloudDev, "developer")).toBe(true);
    expect(matchesPublisherFilter(cloudDev, "all")).toBe(true);
  });
});
