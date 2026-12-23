import * as Haptics from "expo-haptics";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

export function WorkspaceViewToggle<Mode extends string>(props: {
  readonly value: Mode;
  readonly options: ReadonlyArray<{
    readonly value: Mode;
    readonly label: string;
    readonly accessibilityLabel: string;
  }>;
  readonly onChange: (mode: Mode) => void;
}) {
  return (
    <View
      accessibilityRole="tablist"
      className="min-w-0 shrink flex-row rounded-full bg-subtle p-[3px]"
    >
      {props.options.map((option) => {
        const selected = props.value === option.value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={option.accessibilityLabel}
            hitSlop={{ top: 6, bottom: 6 }}
            onPress={() => {
              if (selected) return;
              void Haptics.selectionAsync().catch(() => {});
              props.onChange(option.value);
            }}
            className={cn(
              "min-h-[32px] shrink items-center justify-center rounded-full border px-3 py-1 active:opacity-75",
              selected ? "border-border-subtle bg-screen" : "border-transparent",
            )}
          >
            <AppText
              textRole="label"
              className={cn(
                "text-center font-t3-semibold",
                selected ? "text-primary-text" : "text-foreground-muted",
              )}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}
