import * as Haptics from "expo-haptics";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useBotvisMobileText } from "./i18n";

export function DemoModeBanner(props: {
  readonly onConnectHost: () => void;
  readonly onExitDemo: () => void;
  readonly className?: string | undefined;
}) {
  const t = useBotvisMobileText();

  return (
    <View
      className={
        props.className ??
        "mx-3.5 my-2 flex-row items-center justify-between gap-2 rounded-[16px] border border-border-subtle bg-card px-3 py-2"
      }
    >
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        <View className="size-2 shrink-0 rounded-full bg-adaptive-emerald-600-400" />
        <View className="min-w-0 flex-1">
          <Text textRole="footnote" numberOfLines={1} className="font-t3-semibold text-foreground">
            {t("Demo Workspace", "演示空间（离线）")}
          </Text>
          <Text textRole="caption" numberOfLines={1} className="text-foreground-muted">
            {t("Interactive local sample data", "可交互本地示例数据")}
          </Text>
        </View>
      </View>
      <View className="shrink-0 flex-row items-center gap-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Connect host", "连接主机")}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => {});
            props.onConnectHost();
          }}
          className="rounded-full bg-primary px-2.5 py-1.5 active:opacity-80"
        >
          <Text textRole="micro" className="font-t3-semibold text-primary-foreground">
            {t("Connect", "连接主机")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Exit Demo Workspace", "退出演示空间")}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => {});
            props.onExitDemo();
          }}
          className="rounded-full bg-subtle px-2.5 py-1.5 active:opacity-80"
        >
          <Text textRole="micro" className="font-t3-medium text-foreground-muted">
            {t("Exit", "退出")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
