import type { ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "./AppText";

export function ListSection(props: {
  readonly title?: string;
  readonly titleIcon?: ReactNode;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
  readonly footer?: string;
}) {
  return (
    <View className="gap-2">
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 flex-row items-center gap-2 px-1">
            <View className="h-3.5 w-1 rounded-full bg-primary" />
            {props.titleIcon}
            <Text textRole="footnote" className="shrink font-t3-bold text-foreground">
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View className="workspace-card overflow-hidden border-continuous">{props.children}</View>
      {props.footer ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}
