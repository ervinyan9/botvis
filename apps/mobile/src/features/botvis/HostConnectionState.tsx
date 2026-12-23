import { View } from "react-native";
import Svg, { Defs, Ellipse, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { WorkspaceHalo } from "../../components/WorkspaceHalo";
import { BotvisLogoMark } from "../../components/BotvisLogoMark";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useBotvisMobileText } from "./i18n";

function HostIllustration({ connecting }: { readonly connecting: boolean }) {
  const { colors } = useControlTheme();
  const ink = colors["--color-foreground"];
  const screen = colors["--color-screen"];
  const accent = connecting ? colors["--color-primary"] : colors["--color-foreground-muted"];

  return (
    <View
      className="h-[164px] w-[232px]"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      <Svg width={232} height={164} viewBox="0 0 232 164">
        <Defs>
          <LinearGradient id="glass" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0" stopColor={ink} stopOpacity={0.13} />
            <Stop offset="1" stopColor={ink} stopOpacity={0.025} />
          </LinearGradient>
        </Defs>
        <WorkspaceHalo accent={accent} />
        {connecting ? (
          <Path
            d="M96 32Q106 23 116 32M100 36Q106 31 112 36M105.5 40H106.5"
            fill="none"
            stroke={accent}
            strokeWidth={2.5}
            strokeLinecap="round"
          />
        ) : null}
        <Ellipse cx={116} cy={136} rx={91} ry={5} fill={ink} opacity={0.045} />
        <Rect
          x={45}
          y={47}
          width={122}
          height={80}
          rx={9}
          fill={screen}
          stroke={ink}
          strokeOpacity={0.5}
          strokeWidth={2}
        />
        <Rect x={50} y={52} width={112} height={68} rx={5} fill="url(#glass)" />
        <Path
          d="M33 124H179Q178 133 167 133H45Q34 133 33 124Z"
          fill={screen}
          stroke={ink}
          strokeOpacity={0.5}
          strokeWidth={2}
        />
        <Path d="M34 125H178Q177 132 167 132H45Q35 132 34 125Z" fill={ink} opacity={0.16} />
        <Path d="M94 125H118Q117 128 114 128H98Q95 128 94 125Z" fill={ink} opacity={0.35} />
        <Rect
          x={151}
          y={72}
          width={40}
          height={70}
          rx={9}
          fill={screen}
          stroke={screen}
          strokeWidth={7}
        />
        <Rect
          x={151}
          y={72}
          width={40}
          height={70}
          rx={9}
          fill="url(#glass)"
          stroke={ink}
          strokeOpacity={0.65}
          strokeWidth={2}
        />
        <Path
          d="M167 78H175M165 136H177"
          stroke={ink}
          strokeOpacity={0.45}
          strokeLinecap="round"
          strokeWidth={2}
        />
      </Svg>
      <View className="absolute top-[66px] left-[86px]">
        <BotvisLogoMark size={40} />
      </View>
      <View className="absolute top-[97px] left-[161px]">
        {connecting ? (
          <AppActivityIndicator size={20} color={accent} />
        ) : (
          <SymbolView name="wifi.slash" size={20} tintColor={accent} />
        )}
      </View>
    </View>
  );
}

export function HostConnectionState(props: {
  readonly connecting: boolean;
  readonly host: string | null;
  readonly onManage: () => void;
}) {
  const t = useBotvisMobileText();
  return (
    <View className="grow items-center justify-center px-6 pt-6 pb-16">
      <HostIllustration connecting={props.connecting} />
      <View
        className="mt-4 w-full max-w-[340px] items-center gap-2"
        accessible
        accessibilityLiveRegion="polite"
        accessibilityState={{ busy: props.connecting }}
      >
        <AppText textRole="title" className="text-center font-t3-bold">
          {props.connecting
            ? t("Connecting to host", "正在连接主机")
            : t("Host disconnected", "主机未连接")}
        </AppText>
        <AppText textRole="body" className="text-center text-foreground-muted">
          {props.host?.trim() || t("Botvis host", "Botvis 主机")}
        </AppText>
        {!props.connecting ? (
          <AppText textRole="footnote" className="text-center text-foreground-muted">
            {t("Reconnect or switch hosts in Environments.", "在环境设置中重新连接或切换主机。")}
          </AppText>
        ) : null}
      </View>
      <View className="mt-7">
        <Button
          icon="gearshape"
          tone={props.connecting ? "secondary" : "primary"}
          label={t("Manage Environments", "管理环境")}
          onPress={props.onManage}
        />
      </View>
    </View>
  );
}
