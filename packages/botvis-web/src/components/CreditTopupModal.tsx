import { Dialog, DialogPopup } from "~/components/ui/dialog";

import {
  closeBotvisCreditTopupModal,
  syncBotvisAccountSummary,
  useBotvisStore,
} from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import { CreditTopupPanel } from "./CreditTopupPanel.tsx";

export function CreditTopupModal() {
  const t = useBotvisText();
  const { creditTopupModalOpen, accountSummary } = useBotvisStore();

  return (
    <Dialog
      open={creditTopupModalOpen}
      onOpenChange={(open) => {
        if (!open) closeBotvisCreditTopupModal();
      }}
    >
      <DialogPopup
        className="max-w-4xl overflow-y-auto p-6"
        data-testid="botvis-credit-topup-modal"
      >
        <div className="mb-3 pr-8">
          <h2 className="text-base font-semibold text-foreground">
            {t("Top Up Botvis Credits", "充值 Botvis 官方积分")}
          </h2>
        </div>

        <CreditTopupPanel
          account={accountSummary}
          onAccountUpdated={(next) => syncBotvisAccountSummary(next)}
          compact
        />
      </DialogPopup>
    </Dialog>
  );
}
