import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import * as Application from "expo-application";
import { useGT, useLocale } from "gt-react-native";
import { useRef } from "react";
import { Linking } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Progress } from "../../components/ui/Progress";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useBotvisMobileLocale } from "../botvis/i18n";
import { runAppUpdateCheck } from "../updates/app-updates";
import { useAppUpdateStatus } from "../updates/useAppUpdateStatus";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";

export function SettingsAboutRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title={gt("About")}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <UpdatesSection />
        <AppSettingsSection />
      </ScrollView>
    </SettingsScreen>
  );
}

function UpdatesSection() {
  const gt = useGT();
  const locale = useLocale();
  const { versionLabel, status, statusLabel, lastChecked, progress } = useAppUpdateStatus();
  const busy = status === "checking" || status === "downloading" || status === "restarting";
  const updateInFlight = useRef(false);
  const native = Application.nativeApplicationVersion;
  const build = Application.nativeBuildVersion;
  const nativeLabel = native && build ? `${native} (${build})` : (native ?? gt("Unavailable"));

  async function checkForUpdate() {
    if (updateInFlight.current || busy || status === "disabled") return;
    updateInFlight.current = true;
    const result = await settlePromise(() =>
      runAppUpdateCheck({
        applyMode: status === "ready" ? "immediate" : "background",
        nativeUpdatePending: status === "ready",
        onFailure: (message) => Dialog.alert(gt("Update failed"), message),
      }),
    );
    updateInFlight.current = false;
    if (result._tag === "Failure") Dialog.alert(gt("Update failed"));
  }

  return (
    <SettingsSection title={gt("Updates")}>
      <ListRowLayout
        icon="info.circle"
        label={gt("Running version")}
        detail={versionLabel}
        description={statusLabel}
        meta={
          status === "downloading" ? <Progress value={progress} label={statusLabel} /> : undefined
        }
      />
      <ListRowLayout
        icon="internaldrive"
        label={gt("Installed app version")}
        detail={nativeLabel}
      />
      <ListRowLayout
        icon="clock"
        label={gt("Last checked")}
        description={
          lastChecked
            ? lastChecked.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })
            : gt("Not checked yet")
        }
      />
      <ListActionRow
        icon="arrow.clockwise"
        label={status === "ready" ? gt("Install Now") : gt("Check for updates")}
        loading={busy}
        disabled={status === "disabled"}
        onPress={() => void checkForUpdate()}
      />
      <SettingsRow
        icon="arrow.up.right"
        label={gt("Release notes")}
        onPress={() => {
          void Linking.openURL("https://github.com/yaakua/botvis/releases").catch(() =>
            Dialog.alert(gt("Could not open release notes.")),
          );
        }}
      />
    </SettingsSection>
  );
}

function AppSettingsSection() {
  const gt = useGT();
  const docsAddress = useBotvisMobileLocale() === "zh" ? "botvis.dev/zh/docs" : "botvis.dev/docs";
  return (
    <SettingsSection title={gt("App", { $context: "settings section about this mobile app" })}>
      <SettingsRow
        icon="doc.text"
        label={gt("Documentation")}
        value={docsAddress}
        onPress={() => {
          void Linking.openURL(`https://${docsAddress}`).catch(() => undefined);
        }}
      />
      <SettingsRow
        icon="internaldrive"
        label={gt("Client Storage")}
        target="SettingsClientStorage"
      />
      <SettingsRow icon="stethoscope" label={gt("Diagnostics")} target="SettingsDiagnostics" />
      <SettingsRow
        icon="doc.on.doc"
        label={gt("Open source licenses")}
        target="SettingsOpenSourceLicenses"
      />
      <SettingsRow icon="doc.text" label={gt("Legal")} fullScreenTarget="SettingsLegal" />
    </SettingsSection>
  );
}
