import { View } from "react-native";

import { AppText as Text } from "./AppText";
import type { SheetIntroProps } from "./SheetIntro.types";
export type { SheetIntroProps } from "./SheetIntro.types";

/** Material sheets lead with the question itself, so the eyebrow is left out. */
export function SheetIntro(props: SheetIntroProps) {
  return (
    <View className="workspace-card gap-2 p-4">
      <Text className="text-xl font-t3-medium">{props.title}</Text>
      <Text className="text-base leading-normal text-foreground-secondary">
        {props.description}
      </Text>
    </View>
  );
}
