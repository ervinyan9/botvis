// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import type {
  BotvisFeedbackCreateInput,
  BotvisFeedbackEnvironment,
  BotvisFeedbackItem,
  BotvisFeedbackListResult,
  BotvisFeedbackReply,
  BotvisFeedbackReplyRole,
  BotvisFeedbackStatus,
} from "@botvis/contracts";
import { NotFoundError, ValidationError } from "./errors.ts";
import type { BotvisControlPlane } from "./runtime.ts";

const META_FEEDBACK_CLIENT_TOKEN_KEY = "botvis.feedback.client_token.v1";
const META_FEEDBACK_STATE_KEY = "botvis.feedback.state.v1";
const FEEDBACK_REQUEST_TIMEOUT_MS = 12_000;
const MAX_CACHED_ITEMS = 200;

interface StoredFeedbackRecord {
  id: string;
  installId: string | null;
  title: string | null;
  userId: string | null;
  userName: string | null;
  message: string;
  contactEmail: string | null;
  category: string;
  appVersion: string | null;
  environment: BotvisFeedbackEnvironment | null;
  status: BotvisFeedbackStatus;
  lastReplyAt: string | null;
  lastReplyRole: BotvisFeedbackReplyRole | null;
  replies: BotvisFeedbackReply[];
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface StoredFeedbackState {
  items: StoredFeedbackRecord[];
  readReplyIds: string[];
  lastSyncedAt: string | null;
  hasSubmitted: boolean;
}

function normalizeStatus(raw: unknown): BotvisFeedbackStatus {
  if (raw === "new" || raw === "reviewed" || raw === "resolved" || raw === "archived") {
    return raw;
  }
  return "new";
}

function normalizeReplyRole(raw: unknown): BotvisFeedbackReplyRole | null {
  if (raw === "admin" || raw === "user") return raw;
  return null;
}

function parseFeedbackReply(raw: unknown): BotvisFeedbackReply | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== "string" || typeof rec.message !== "string") return null;
  return {
    id: rec.id,
    feedbackId: typeof rec.feedbackId === "string" ? rec.feedbackId : "",
    authorRole: rec.authorRole === "admin" ? "admin" : "user",
    authorUserId: typeof rec.authorUserId === "string" ? rec.authorUserId : null,
    authorName: typeof rec.authorName === "string" ? rec.authorName : null,
    message: rec.message,
    createdAt: typeof rec.createdAt === "string" ? rec.createdAt : new Date().toISOString(),
  };
}

function parseFeedbackEnvironment(raw: unknown): BotvisFeedbackEnvironment | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const providers = Array.isArray(rec.providers)
    ? rec.providers.filter((item): item is string => typeof item === "string")
    : [];
  return {
    os: typeof rec.os === "string" ? rec.os : null,
    osRelease: typeof rec.osRelease === "string" ? rec.osRelease : null,
    arch: typeof rec.arch === "string" ? rec.arch : null,
    mode: typeof rec.mode === "string" ? rec.mode : null,
    systemLabel: typeof rec.systemLabel === "string" ? rec.systemLabel : null,
    providers,
  };
}

function parseStoredFeedbackRecord(raw: unknown): StoredFeedbackRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== "string" || typeof rec.message !== "string") return null;
  const replies = Array.isArray(rec.replies)
    ? rec.replies
        .map(parseFeedbackReply)
        .filter((item): item is BotvisFeedbackReply => item !== null)
    : [];
  const createdAt = typeof rec.createdAt === "string" ? rec.createdAt : new Date().toISOString();
  const updatedAt = typeof rec.updatedAt === "string" ? rec.updatedAt : createdAt;
  return {
    id: rec.id,
    installId: typeof rec.installId === "string" ? rec.installId : null,
    title: typeof rec.title === "string" && rec.title.trim() ? rec.title.trim() : null,
    userId: typeof rec.userId === "string" ? rec.userId : null,
    userName: typeof rec.userName === "string" ? rec.userName : null,
    message: rec.message,
    contactEmail: typeof rec.contactEmail === "string" ? rec.contactEmail : null,
    category: typeof rec.category === "string" && rec.category.trim() ? rec.category : "general",
    appVersion: typeof rec.appVersion === "string" ? rec.appVersion : null,
    environment: parseFeedbackEnvironment(rec.environment),
    status: normalizeStatus(rec.status),
    lastReplyAt: typeof rec.lastReplyAt === "string" ? rec.lastReplyAt : null,
    lastReplyRole: normalizeReplyRole(rec.lastReplyRole),
    replies,
    submittedAt: typeof rec.submittedAt === "string" ? rec.submittedAt : null,
    createdAt,
    updatedAt,
  };
}

function sortFeedbackItems(items: ReadonlyArray<StoredFeedbackRecord>): StoredFeedbackRecord[] {
  return [...items].toSorted((a, b) => {
    const aActivity = a.lastReplyAt ?? a.updatedAt;
    const bActivity = b.lastReplyAt ?? b.updatedAt;
    return bActivity.localeCompare(aActivity) || b.id.localeCompare(a.id);
  });
}

function toFeedbackItem(
  record: StoredFeedbackRecord,
  readReplyIds: ReadonlySet<string>,
): BotvisFeedbackItem {
  let unreadReplyCount = 0;
  for (const reply of record.replies) {
    if (reply.authorRole === "admin" && !readReplyIds.has(reply.id)) {
      unreadReplyCount += 1;
    }
  }
  return {
    ...record,
    replies: [...record.replies],
    unreadReplyCount,
    hasUnreadReply: unreadReplyCount > 0,
  };
}

function summarizeTotalUnread(
  items: ReadonlyArray<StoredFeedbackRecord>,
  readReplyIds: ReadonlySet<string>,
): number {
  let total = 0;
  for (const item of items) {
    for (const reply of item.replies) {
      if (reply.authorRole === "admin" && !readReplyIds.has(reply.id)) {
        total += 1;
      }
    }
  }
  return total;
}

export class BotvisFeedbackService {
  private readonly cp: BotvisControlPlane;

  constructor(cp: BotvisControlPlane) {
    this.cp = cp;
  }

  getBackendUrl(): string {
    return this.cp.gateway.getWebUrl();
  }

  private getOrCreateClientToken(): string {
    const existing = this.cp.store.getMeta(META_FEEDBACK_CLIENT_TOKEN_KEY)?.trim();
    if (existing && existing.length >= 32) {
      return existing;
    }
    const generated = NodeCrypto.randomBytes(32).toString("hex");
    this.cp.store.setMeta(META_FEEDBACK_CLIENT_TOKEN_KEY, generated);
    return generated;
  }

  private readState(): StoredFeedbackState {
    const raw = this.cp.store.getMeta(META_FEEDBACK_STATE_KEY);
    if (!raw) {
      return {
        items: [],
        readReplyIds: [],
        lastSyncedAt: null,
        hasSubmitted: false,
      };
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredFeedbackState>;
      const items = Array.isArray(parsed.items)
        ? parsed.items
            .map(parseStoredFeedbackRecord)
            .filter((item): item is StoredFeedbackRecord => item !== null)
        : [];
      const readReplyIds = Array.isArray(parsed.readReplyIds)
        ? parsed.readReplyIds.filter((item): item is string => typeof item === "string")
        : [];
      return {
        items: sortFeedbackItems(items).slice(0, MAX_CACHED_ITEMS),
        readReplyIds,
        lastSyncedAt: typeof parsed.lastSyncedAt === "string" ? parsed.lastSyncedAt : null,
        hasSubmitted: Boolean(parsed.hasSubmitted) || items.length > 0,
      };
    } catch {
      return {
        items: [],
        readReplyIds: [],
        lastSyncedAt: null,
        hasSubmitted: false,
      };
    }
  }

  private writeState(state: StoredFeedbackState): void {
    const trimmed: StoredFeedbackState = {
      items: sortFeedbackItems(state.items).slice(0, MAX_CACHED_ITEMS),
      readReplyIds: [...new Set(state.readReplyIds)].slice(-2000),
      lastSyncedAt: state.lastSyncedAt,
      hasSubmitted: state.hasSubmitted || state.items.length > 0,
    };
    this.cp.store.setMeta(META_FEEDBACK_STATE_KEY, JSON.stringify(trimmed));
  }

  private async buildAuthHeaders(): Promise<Headers> {
    const headers = new Headers({
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Botvis-Feedback-Token": this.getOrCreateClientToken(),
    });
    const bearer = await this.cp.gateway.getOptionalBearerToken();
    if (bearer) {
      headers.set("Authorization", `Bearer ${bearer}`);
    }
    return headers;
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FEEDBACK_REQUEST_TIMEOUT_MS);
    try {
      return await this.cp.gateway.getFetchImpl()(url, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private buildListResult(
    state: StoredFeedbackState,
    syncError: string | null = null,
  ): BotvisFeedbackListResult {
    const readSet = new Set(state.readReplyIds);
    const items = sortFeedbackItems(state.items).map((record) => toFeedbackItem(record, readSet));
    const unreadReplyCount = items.reduce((sum, item) => sum + item.unreadReplyCount, 0);
    return {
      items,
      unreadReplyCount,
      backendUrl: this.getBackendUrl(),
      syncedAt: state.lastSyncedAt,
      syncError,
    };
  }

  getCachedFeedback(): BotvisFeedbackListResult {
    return this.buildListResult(this.readState(), null);
  }

  async listFeedback(options: { sync?: boolean } = {}): Promise<BotvisFeedbackListResult> {
    const shouldSync = options.sync !== false;
    const state = this.readState();
    const accountConnected = this.cp.gateway.getAccountState().connected;

    if (!shouldSync || (!state.hasSubmitted && state.items.length === 0 && !accountConnected)) {
      return this.buildListResult(state, null);
    }

    const prevReadSet = new Set(state.readReplyIds);
    const prevUnread = summarizeTotalUnread(state.items, prevReadSet);
    const prevSignature = JSON.stringify(
      state.items.map((item) => [item.id, item.status, item.updatedAt, item.replies.length]),
    );

    const backendUrl = this.getBackendUrl();
    try {
      const headers = await this.buildAuthHeaders();
      const response = await this.fetchWithTimeout(`${backendUrl}/api/v1/feedback/mine?limit=100`, {
        method: "GET",
        headers,
      });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        return this.buildListResult(
          state,
          `Failed to sync feedback replies (${response.status})${text ? `: ${text.slice(0, 140)}` : ""}`,
        );
      }

      const payload = (await response.json()) as { items?: unknown[] };
      const remoteItems = Array.isArray(payload.items)
        ? payload.items
            .map(parseStoredFeedbackRecord)
            .filter((item): item is StoredFeedbackRecord => item !== null)
        : [];

      const nextState: StoredFeedbackState = {
        ...state,
        items: sortFeedbackItems(remoteItems),
        lastSyncedAt: this.cp.nowDate().toISOString(),
        hasSubmitted: state.hasSubmitted || remoteItems.length > 0,
      };
      this.writeState(nextState);

      const nextUnread = summarizeTotalUnread(nextState.items, prevReadSet);
      const nextSignature = JSON.stringify(
        nextState.items.map((item) => [item.id, item.status, item.updatedAt, item.replies.length]),
      );
      if (nextUnread !== prevUnread || nextSignature !== prevSignature) {
        this.cp.publishDomainEvent("system", "feedback", "feedback.updated", {
          unreadReplyCount: nextUnread,
          itemCount: nextState.items.length,
        });
      }
      return this.buildListResult(nextState, null);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return this.buildListResult(state, detail);
    }
  }

  async syncIfRelevant(): Promise<BotvisFeedbackListResult | null> {
    const state = this.readState();
    const accountConnected = this.cp.gateway.getAccountState().connected;
    if (!state.hasSubmitted && state.items.length === 0 && !accountConnected) {
      return null;
    }
    return await this.listFeedback({ sync: true });
  }

  async submitFeedback(input: BotvisFeedbackCreateInput): Promise<BotvisFeedbackItem> {
    const message = input.message.trim();
    if (message.length < 1) {
      throw new ValidationError("Feedback message is required");
    }
    if (message.length > 20_000) {
      throw new ValidationError("Feedback message must be 20,000 characters or fewer");
    }

    const title = input.title?.trim() || undefined;
    const account = this.cp.gateway.getAccountState();
    const contactEmail = input.contact?.trim() || account.user?.email?.trim() || undefined;
    const category = input.category ?? "general";
    const includeSystemInfo = input.includeSystemInfo !== false;
    const nowIso = this.cp.nowDate().toISOString();
    const clientToken = this.getOrCreateClientToken();

    const body: Record<string, unknown> = {
      title,
      message,
      contactEmail,
      category,
      clientToken,
      userName: account.user?.name ?? undefined,
      submittedAt: nowIso,
    };

    if (includeSystemInfo) {
      body.appVersion = input.appVersion?.trim() || undefined;
      body.environment = {
        os: process.platform,
        osRelease: NodeOS.release(),
        arch: process.arch,
        mode: "desktop",
        systemLabel: input.systemLabel?.trim() || `${process.platform} (${process.arch})`,
        providers: Array.isArray(input.providers) ? input.providers : [],
      };
    }

    const backendUrl = this.getBackendUrl();
    const headers = await this.buildAuthHeaders();
    const response = await this.fetchWithTimeout(`${backendUrl}/api/v1/feedback`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    const rawText = await response.text().catch(() => "");
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }

    if (!response.ok) {
      const errMsg =
        typeof parsed.error === "string" && parsed.error.trim()
          ? parsed.error.trim()
          : `Failed to submit feedback (${response.status})`;
      throw new ValidationError(errMsg);
    }

    const returnedRecord =
      parseStoredFeedbackRecord(parsed.feedback) ??
      ({
        id: typeof parsed.id === "string" ? parsed.id : `fb_${NodeCrypto.randomUUID()}`,
        installId: null,
        title: title ?? null,
        userId: account.user?.id ?? null,
        userName: account.user?.name ?? null,
        message,
        contactEmail: contactEmail ?? null,
        category,
        appVersion: includeSystemInfo ? (input.appVersion?.trim() ?? null) : null,
        environment: includeSystemInfo
          ? {
              os: process.platform,
              osRelease: NodeOS.release(),
              arch: process.arch,
              mode: "desktop",
              systemLabel: input.systemLabel?.trim() ?? `${process.platform} (${process.arch})`,
              providers: Array.isArray(input.providers) ? [...input.providers] : [],
            }
          : null,
        status: "new",
        lastReplyAt: null,
        lastReplyRole: null,
        replies: [],
        submittedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      } satisfies StoredFeedbackRecord);

    const state = this.readState();
    const mergedItems = [
      returnedRecord,
      ...state.items.filter((existing) => existing.id !== returnedRecord.id),
    ];
    const nextState: StoredFeedbackState = {
      ...state,
      items: sortFeedbackItems(mergedItems),
      lastSyncedAt: nowIso,
      hasSubmitted: true,
    };
    this.writeState(nextState);

    const readSet = new Set(nextState.readReplyIds);
    const unreadReplyCount = summarizeTotalUnread(nextState.items, readSet);
    this.cp.publishDomainEvent("system", "feedback", "feedback.updated", {
      feedbackId: returnedRecord.id,
      unreadReplyCount,
    });

    return toFeedbackItem(returnedRecord, readSet);
  }

  async replyToFeedback(
    feedbackId: string,
    rawMessage: string,
  ): Promise<{ feedback: BotvisFeedbackItem; reply: BotvisFeedbackReply }> {
    const id = feedbackId.trim();
    const message = rawMessage.trim();
    if (!id) throw new ValidationError("Feedback ID is required");
    if (!message) throw new ValidationError("Reply message is required");
    if (message.length > 10_000) {
      throw new ValidationError("Reply message must be 10,000 characters or fewer");
    }

    const backendUrl = this.getBackendUrl();
    const headers = await this.buildAuthHeaders();
    const response = await this.fetchWithTimeout(
      `${backendUrl}/api/v1/feedback/${encodeURIComponent(id)}/reply`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ message }),
      },
    );

    const rawText = await response.text().catch(() => "");
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }

    if (response.status === 404) {
      throw new NotFoundError("Feedback not found");
    }
    if (!response.ok) {
      const errMsg =
        typeof parsed.error === "string" && parsed.error.trim()
          ? parsed.error.trim()
          : `Failed to send reply (${response.status})`;
      throw new ValidationError(errMsg);
    }

    const updatedRecord = parseStoredFeedbackRecord(parsed.feedback);
    const reply = parseFeedbackReply(parsed.reply);
    if (!updatedRecord || !reply) {
      throw new ValidationError("Unexpected feedback reply response from backend");
    }

    const state = this.readState();
    const readSet = new Set(state.readReplyIds);
    for (const itemReply of updatedRecord.replies) {
      if (itemReply.authorRole === "admin") {
        readSet.add(itemReply.id);
      }
    }

    const mergedItems = [
      updatedRecord,
      ...state.items.filter((existing) => existing.id !== updatedRecord.id),
    ];
    const nextState: StoredFeedbackState = {
      ...state,
      items: sortFeedbackItems(mergedItems),
      readReplyIds: [...readSet],
      lastSyncedAt: this.cp.nowDate().toISOString(),
      hasSubmitted: true,
    };
    this.writeState(nextState);

    const unreadReplyCount = summarizeTotalUnread(nextState.items, readSet);
    this.cp.publishDomainEvent("system", "feedback", "feedback.updated", {
      feedbackId: updatedRecord.id,
      unreadReplyCount,
    });

    return {
      feedback: toFeedbackItem(updatedRecord, readSet),
      reply,
    };
  }

  markFeedbackRead(feedbackId: string): BotvisFeedbackListResult {
    const id = feedbackId.trim();
    const state = this.readState();
    const target = state.items.find((item) => item.id === id);
    if (!target) {
      return this.buildListResult(state, null);
    }

    const readSet = new Set(state.readReplyIds);
    let changed = false;
    for (const reply of target.replies) {
      if (reply.authorRole === "admin" && !readSet.has(reply.id)) {
        readSet.add(reply.id);
        changed = true;
      }
    }

    if (!changed) {
      return this.buildListResult(state, null);
    }

    const nextState: StoredFeedbackState = {
      ...state,
      readReplyIds: [...readSet],
    };
    this.writeState(nextState);

    const unreadReplyCount = summarizeTotalUnread(nextState.items, readSet);
    this.cp.publishDomainEvent("system", "feedback", "feedback.updated", {
      feedbackId: id,
      unreadReplyCount,
    });
    return this.buildListResult(nextState, null);
  }
}
