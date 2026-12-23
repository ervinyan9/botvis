import { useBotvisMobileText } from "./i18n";
import type { SessionsViewMode } from "./use-sessions-view-mode";
import { WorkspaceViewToggle } from "./WorkspaceViewToggle";

export function SessionsViewModeToggle(props: {
  readonly value: SessionsViewMode;
  readonly onChange: (mode: SessionsViewMode) => void;
}) {
  const t = useBotvisMobileText();
  return (
    <WorkspaceViewToggle<SessionsViewMode>
      {...props}
      options={[
        {
          value: "sessions",
          label: t("Sessions", "按会话"),
          accessibilityLabel: t("Sessions view", "按会话视图"),
        },
        {
          value: "projects",
          label: t("Projects", "按项目"),
          accessibilityLabel: t("Projects view", "按项目视图"),
        },
      ]}
    />
  );
}
