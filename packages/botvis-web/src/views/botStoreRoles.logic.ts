import type {
  BotPackProtectionMode,
  BotPackPublisherType,
  BotTemplate,
  BotvisAccountState,
  BotvisDeveloperApplicationSummary,
  BotvisUserRole,
  CloudBotStoreListing,
  CloudBotStoreVersion,
} from "@botvis/contracts";
import type { BotRosterItem } from "../api.ts";

export type StorePublisherFilter = "all" | "official" | "developer";

export type StorePublishCapabilityMode =
  | "not_signed_in"
  | "developer_role_required"
  | "review_required"
  | "official_direct";

export interface StorePublishCapability {
  readonly canPublish: boolean;
  readonly canExportOffline: boolean;
  readonly mode: StorePublishCapabilityMode;
  readonly role: BotvisUserRole;
  readonly developerApplication: BotvisDeveloperApplicationSummary | null;
  readonly applyUrl: string;
}

export function resolveEffectiveUserRole(
  account: Pick<BotvisAccountState, "connected" | "role" | "user"> | null | undefined,
): BotvisUserRole {
  if (!account?.connected) return "user";
  const raw = account.role ?? account.user?.role;
  if (raw === "admin" || account.user?.isAdmin) return "admin";
  if (raw === "developer") return "developer";
  return "user";
}

/** Resolves store publishing rules across user/developer/admin while keeping offline .botpack export enabled. */
export function resolveStorePublishCapability(
  account: BotvisAccountState | null | undefined,
): StorePublishCapability {
  const applyUrl =
    account?.developerApplyUrl ||
    (account?.webUrl
      ? `${account.webUrl.replace(/\/+$/u, "")}/account`
      : "https://botvis.dev/account");

  if (!account?.connected) {
    return {
      canPublish: false,
      canExportOffline: true,
      mode: "not_signed_in",
      role: "user",
      developerApplication: null,
      applyUrl,
    };
  }

  const role = resolveEffectiveUserRole(account);
  if (role === "admin") {
    return {
      canPublish: true,
      canExportOffline: true,
      mode: "official_direct",
      role,
      developerApplication: account.developerApplication ?? null,
      applyUrl,
    };
  }

  if (role === "developer") {
    return {
      canPublish: true,
      canExportOffline: true,
      mode: "review_required",
      role,
      developerApplication: account.developerApplication ?? null,
      applyUrl,
    };
  }

  return {
    canPublish: false,
    canExportOffline: true,
    mode: "developer_role_required",
    role: "user",
    developerApplication: account.developerApplication ?? null,
    applyUrl,
  };
}

export function isBotStoreProtected(
  bot: Pick<BotRosterItem, "protectionMode"> | null | undefined,
): boolean {
  return bot?.protectionMode === "store_protected";
}

export function partitionExportableBots(bots: ReadonlyArray<BotRosterItem>): {
  readonly exportable: BotRosterItem[];
  readonly protectedBots: BotRosterItem[];
} {
  const exportable: BotRosterItem[] = [];
  const protectedBots: BotRosterItem[] = [];
  for (const bot of bots) {
    if (isBotStoreProtected(bot)) {
      protectedBots.push(bot);
    } else {
      exportable.push(bot);
    }
  }
  return { exportable, protectedBots };
}

export function resolveTemplatePublisherType(
  tpl: Pick<BotTemplate, "source" | "publisherType" | "authorName">,
): BotPackPublisherType {
  if (tpl.publisherType === "official") return "official";
  if (tpl.publisherType === "developer") return "developer";
  if (tpl.source !== "cloud") return "official";
  if (tpl.authorName === "Botvis Official") return "official";
  return "developer";
}

export function resolveTemplateProtectionMode(
  tpl: Pick<BotTemplate, "source" | "protectionMode">,
): BotPackProtectionMode {
  if (tpl.protectionMode === "store_protected") return "store_protected";
  if (tpl.protectionMode === "local_share") return "local_share";
  return tpl.source === "cloud" ? "store_protected" : "local_share";
}

export interface ListingReviewDisplayState {
  readonly status: "pending_review" | "published" | "rejected" | "unlisted";
  readonly hasPendingUpdate: boolean;
  readonly pendingVersion: string | null;
  readonly reviewNote: string | null;
}

export function resolveListingReviewDisplay(
  listing: CloudBotStoreListing,
): ListingReviewDisplayState {
  const hasPendingUpdate = Boolean(
    listing.pendingVersion ||
    (listing.status === "published" && listing.latestVersionReviewStatus === "pending_review"),
  );
  if (listing.status === "pending_review" || listing.reviewStatus === "pending_review") {
    return {
      status: "pending_review",
      hasPendingUpdate,
      pendingVersion: listing.pendingVersion ?? listing.latestVersion,
      reviewNote: listing.reviewNote ?? null,
    };
  }
  if (listing.status === "rejected" || listing.reviewStatus === "rejected") {
    return {
      status: "rejected",
      hasPendingUpdate: false,
      pendingVersion: null,
      reviewNote: listing.reviewNote ?? null,
    };
  }
  if (listing.status === "published") {
    return {
      status: "published",
      hasPendingUpdate,
      pendingVersion: listing.pendingVersion ?? null,
      reviewNote: listing.reviewNote ?? null,
    };
  }
  return {
    status: "unlisted",
    hasPendingUpdate,
    pendingVersion: listing.pendingVersion ?? null,
    reviewNote: listing.reviewNote ?? null,
  };
}

export function buildStorePublishSuccessNotice(params: {
  readonly listing: CloudBotStoreListing;
  readonly version?: CloudBotStoreVersion | undefined;
  readonly role: BotvisUserRole;
  readonly isUpdate: boolean;
  readonly locale: "zh" | "en";
}): string {
  const { listing, version, role, isUpdate, locale } = params;
  const submittedVersion = version?.version || listing.pendingVersion || listing.latestVersion;
  const pendingReview =
    listing.status === "pending_review" ||
    version?.reviewStatus === "pending_review" ||
    role === "developer";

  if (role === "admin") {
    return locale === "zh"
      ? `👑 管理员免审直发成功：「${listing.name}」（v${submittedVersion}）已作为「官方出品」直接上架商城。`
      : `👑 Direct official publish succeeded: "${listing.name}" (v${submittedVersion}) is now live as Botvis Official.`;
  }

  if (pendingReview) {
    return locale === "zh"
      ? isUpdate
        ? `「${listing.name}」新版本 v${submittedVersion} 已进入管理员审核（审核期间线上旧版 v${listing.latestVersion} 不受影响）。`
        : `「${listing.name}」（v${submittedVersion}）已提交并进入管理员审核，审核通过后将自动展示在商城（审核期间可在「我的发布」查看进度）。`
      : isUpdate
        ? `"${listing.name}" v${submittedVersion} has been submitted for admin review (current live v${listing.latestVersion} remains unaffected).`
        : `"${listing.name}" (v${submittedVersion}) has been submitted for admin review. Track status under My Publications.`;
  }

  return locale === "zh"
    ? `已将「${listing.name}」（v${submittedVersion}）同步至云端 Bot 商城。`
    : `Synced "${listing.name}" (v${submittedVersion}) to Cloud Bot Store.`;
}

export function matchesPublisherFilter(
  tpl: Pick<BotTemplate, "source" | "publisherType" | "authorName">,
  filter: StorePublisherFilter,
): boolean {
  if (filter === "all") return true;
  return resolveTemplatePublisherType(tpl) === filter;
}
