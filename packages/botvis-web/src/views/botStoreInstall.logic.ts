import type {
  BotPackCapabilitySlotBinding,
  BotPackCapabilitySlotProbe,
  BotPackInstallInput,
  BotPackLockRecord,
  BotPackPreflightReport,
  BotTemplate,
} from "@botvis/contracts";

export interface BotStoreDeployOptions {
  readonly acceptPermissions: boolean;
  readonly allowIncompatibleOs: boolean;
  readonly slotBindings?: Readonly<Record<string, BotPackCapabilitySlotBinding>> | undefined;
}

export interface SlotBindingOption {
  readonly value: string;
  readonly label: string;
  readonly binding: BotPackCapabilitySlotBinding;
}

export type BotStoreCardPrimaryAction =
  | { readonly kind: "open_update_merge"; readonly pack: BotPackLockRecord }
  | { readonly kind: "open_detail_modal" };

/**
 * Finds an active (non-detached) installed Bot Pack corresponding to a cloud store template.
 */
export function findMatchingInstalledPack(
  tpl: BotTemplate,
  installedPacks: ReadonlyArray<BotPackLockRecord>,
): BotPackLockRecord | null {
  if (tpl.source !== "cloud") return null;
  const slug = tpl.storeSlug?.trim();
  const listingId = tpl.storeListingId?.trim();
  if (!slug && !listingId) return null;

  return (
    installedPacks.find(
      (pack) =>
        !pack.detached &&
        ((Boolean(slug) && pack.slug === slug) ||
          (Boolean(listingId) && pack.listingId === listingId)),
    ) ?? null
  );
}

/**
 * Determines what happens when clicking the primary action button on a Bot Store card:
 * - Cloud card with an existing non-detached installed pack -> open 3-way semantic merge modal (B2).
 * - All new installs (builtin single/cluster, cloud new install, detached re-install) ->
 *   open BotStoreDetailModal first so permissions checklist, OS guard, and slot bindings are enforced (B1 + B3 + B5).
 */
export function resolveBotStoreCardAction(
  tpl: BotTemplate,
  installedPacks: ReadonlyArray<BotPackLockRecord>,
): BotStoreCardPrimaryAction {
  const matchingPack = findMatchingInstalledPack(tpl, installedPacks);
  if (matchingPack) {
    return { kind: "open_update_merge", pack: matchingPack };
  }
  return { kind: "open_detail_modal" };
}

/**
 * Determines whether the confirm-install button in BotStoreDetailModal can be enabled.
 * Blocks when preflight is still running, permissions are not accepted, or OS is incompatible
 * without an explicit user override checkbox.
 */
export function canConfirmBotPackInstall(params: {
  readonly checkingDeps: boolean;
  readonly preflight: BotPackPreflightReport | null;
  readonly permissionsAccepted: boolean;
  readonly allowIncompatibleOs: boolean;
}): boolean {
  if (params.checkingDeps) return false;
  if (params.preflight && !params.permissionsAccepted) return false;
  if (params.preflight && !params.preflight.osCompatible && !params.allowIncompatibleOs) {
    return false;
  }
  return true;
}

/**
 * Builds selectable capability slot binding options for a preflight slot probe (B5).
 */
export function buildSlotBindingOptions(
  slot: BotPackCapabilitySlotProbe,
  locale: "zh" | "en",
): SlotBindingOption[] {
  const options: SlotBindingOption[] = [];
  let hasGatewayCandidate = false;

  for (const candidate of slot.candidates) {
    const isGateway = candidate.source === "gateway";
    if (isGateway) hasGatewayCandidate = true;
    const mode: BotPackCapabilitySlotBinding["mode"] = isGateway
      ? "official_gateway"
      : "reused_local";
    const label = isGateway
      ? locale === "zh"
        ? candidate.label.includes("官方") || candidate.label.includes("默认")
          ? candidate.label
          : `Botvis 官方连接器 · ${candidate.label}`
        : `Botvis Official Connector · ${candidate.label}`
      : locale === "zh"
        ? `复用本机能力 · ${candidate.label}`
        : `Reuse Local · ${candidate.label}`;

    options.push({
      value: `candidate:${candidate.id}`,
      label,
      binding: {
        slotKey: slot.slotKey,
        mode,
        targetSource: candidate.source,
        targetId: candidate.id,
        targetLabel: candidate.label,
      },
    });
  }

  if (slot.candidates.length > 0 && !hasGatewayCandidate) {
    const label = locale === "zh" ? "Botvis 官方连接器" : "Botvis Official Connector";
    options.push({
      value: "official_gateway",
      label,
      binding: {
        slotKey: slot.slotKey,
        mode: "official_gateway",
        targetSource: "gateway",
        targetId: `gateway:${slot.slotKey}`,
        targetLabel: label,
      },
    });
  }

  if (!slot.required) {
    const label = locale === "zh" ? "延迟绑定 (Lazy Binding)" : "Deferred (Lazy Binding)";
    options.push({
      value: "deferred_lazy",
      label,
      binding: {
        slotKey: slot.slotKey,
        mode: "deferred_lazy",
        targetLabel: label,
      },
    });
  }

  return options;
}

/**
 * Computes default slot bindings from a preflight probe list:
 * prefers reusing detected local capabilities, then recommended gateway candidate,
 * then deferred lazy binding for optional slots.
 */
export function buildDefaultSlotBindings(
  slots: ReadonlyArray<BotPackCapabilitySlotProbe>,
  locale: "zh" | "en",
): Record<string, BotPackCapabilitySlotBinding> {
  const result: Record<string, BotPackCapabilitySlotBinding> = {};

  for (const slot of slots) {
    const options = buildSlotBindingOptions(slot, locale);
    if (options.length === 0) continue;

    const recommendedValue = slot.recommendedCandidateId
      ? `candidate:${slot.recommendedCandidateId}`
      : null;
    const preferredLocal =
      options.find(
        (opt) => opt.binding.mode === "reused_local" && opt.value === recommendedValue,
      ) ?? options.find((opt) => opt.binding.mode === "reused_local");
    const preferredRecommended = recommendedValue
      ? options.find((opt) => opt.value === recommendedValue)
      : undefined;
    const chosen = preferredLocal ?? preferredRecommended ?? options[0]!;
    result[slot.slotKey] = chosen.binding;
  }

  return result;
}

/**
 * Resolves the active option `value` for a slot's `<select>` element.
 */
export function resolveSelectedSlotOptionValue(
  binding: BotPackCapabilitySlotBinding | undefined,
  options: ReadonlyArray<SlotBindingOption>,
): string {
  if (options.length === 0) return "";
  if (!binding) return options[0]!.value;

  if (binding.targetId) {
    const exactCandidate = options.find((opt) => opt.value === `candidate:${binding.targetId}`);
    if (exactCandidate) return exactCandidate.value;
  }
  const byMode = options.find((opt) => opt.binding.mode === binding.mode);
  return byMode?.value ?? options[0]!.value;
}

/**
 * Builds the unified `api.installBotPack(...)` payload for both built-in and cloud templates.
 */
export function buildBotPackInstallPayload(
  tpl: BotTemplate,
  options: BotStoreDeployOptions & { readonly locale: "zh" | "en" },
): BotPackInstallInput {
  const slotBindings =
    options.slotBindings && Object.keys(options.slotBindings).length > 0
      ? options.slotBindings
      : undefined;

  if (tpl.source === "cloud" && tpl.storeSlug) {
    return {
      cloudSlug: tpl.storeSlug,
      source: "cloud",
      listingId: tpl.storeListingId ?? null,
      acceptPermissions: options.acceptPermissions,
      allowIncompatibleOs: options.allowIncompatibleOs,
      slotBindings,
      locale: options.locale,
    };
  }

  return {
    templateId: tpl.id,
    source: "builtin",
    acceptPermissions: options.acceptPermissions,
    allowIncompatibleOs: options.allowIncompatibleOs,
    slotBindings,
    locale: options.locale,
  };
}
