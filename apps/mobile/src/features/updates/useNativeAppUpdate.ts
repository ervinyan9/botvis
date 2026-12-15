import { useAtomValue } from "@effect/atom-react";

import { nativeAppUpdateAtom } from "./native-app-updates";

export function useNativeAppUpdate() {
  return useAtomValue(nativeAppUpdateAtom);
}
