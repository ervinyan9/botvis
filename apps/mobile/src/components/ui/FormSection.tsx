import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "./AppText";
import type { FormFieldProps, FormSectionProps } from "./FormSection.types";
export type { FormFieldProps, FormSectionProps } from "./FormSection.types";

export function FormSection(props: FormSectionProps) {
  return (
    <View className="workspace-card gap-3 p-4">
      <Text className="text-sm font-t3-bold text-foreground">{props.title}</Text>
      {props.children}
    </View>
  );
}

export function FormField({ label, ...props }: FormFieldProps) {
  return (
    <View className="gap-1.5">
      {label ? (
        <Text textRole="label" className="font-t3-medium text-foreground-muted">
          {label}
        </Text>
      ) : null}
      <TextInput {...props} className="rounded-xl" />
    </View>
  );
}
