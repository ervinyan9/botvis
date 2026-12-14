import { useGT } from "gt-react";
import { BotIcon, CalendarClockIcon, FolderIcon } from "lucide-react";

import { SidebarCompactTooltip, useSidebarCompact } from "../adaptiveSidebar/adaptiveSidebar";
import { SidebarMenuItem } from "../components/ui/sidebar";
import { SlidingTabIndicator } from "../components/ui/motion";
import { cn } from "../lib/utils";
import {
  getSidebarViewMode,
  setSidebarViewMode,
  formatSidebarUnreadCount,
  getSidebarCategoryBadgeTotal,
  resolveSidebarCategoryBadgeTone,
  type SidebarViewBadgeTone,
  type SidebarViewCategoryBadgeCounts,
  type SidebarViewMode,
  useSidebarViewMode,
  useSidebarViewUnreadCounts,
} from "./sidebarViewMode";

const BADGE_TONE_CLASS: Record<SidebarViewBadgeTone, string> = {
  pending_approval: "bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300",
  running: "bg-sky-500/15 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300",
  unread: "bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
};

function TabStatusBadge({
  category,
  counts,
}: {
  readonly category: SidebarViewMode;
  readonly counts: SidebarViewCategoryBadgeCounts;
}) {
  const total = getSidebarCategoryBadgeTotal(counts);
  const label = formatSidebarUnreadCount(total);
  const tone = resolveSidebarCategoryBadgeTone(counts);
  if (!label || !tone) return null;
  return (
    <span
      data-testid={`sidebar-view-mode-${category}-badge`}
      data-unread-category={category}
      data-badge-tone={tone}
      data-pending-approval={counts.pendingApproval}
      data-running={counts.running}
      data-unread={counts.unread}
      className={cn(
        "inline-flex h-3.5 min-w-3.5 shrink-0 items-center justify-center rounded-full px-1 font-mono text-3xs leading-none font-semibold tabular-nums",
        BADGE_TONE_CLASS[tone],
      )}
    >
      {label}
    </span>
  );
}

const modes = ["bots", "projects", "tasks"] as const;

function bindSwipe(node: HTMLDivElement | null) {
  if (!node) return;
  let last = -Infinity;
  let distance = 0;
  let switched = false;
  function onWheel(event: WheelEvent) {
    if (event.ctrlKey || event.metaKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    // Trackpad inertia belongs to the same gesture.
    if (event.timeStamp - last > 160) {
      distance = 0;
      switched = false;
    }
    last = event.timeStamp;
    if (switched) return;
    distance += event.deltaX * (event.deltaMode === 0 ? 1 : 16);
    if (Math.abs(distance) < 32) return;
    switched = true;
    const next = modes[modes.indexOf(getSidebarViewMode()) + Math.sign(distance)];
    if (next) setSidebarViewMode(next);
  }
  node.addEventListener("wheel", onWheel, { passive: false });
  return () => node.removeEventListener("wheel", onWheel);
}

export function SidebarViewModeToggle() {
  const gt = useGT();
  const [mode, setMode] = useSidebarViewMode();
  const counts = useSidebarViewUnreadCounts();
  const compact = useSidebarCompact();
  const labels = {
    bots: gt("Bot", { $context: "sidebar view mode toggle" }),
    projects: gt("Projects"),
    tasks: gt("Tasks", { $context: "sidebar view mode toggle" }),
  };
  const icons = { bots: BotIcon, projects: FolderIcon, tasks: CalendarClockIcon };
  return (
    <SidebarMenuItem data-sidebar-view-switcher="" className="min-w-0 w-full">
      <div
        ref={compact ? undefined : bindSwipe}
        role="tablist"
        aria-label={gt("Sidebar view")}
        aria-orientation={compact ? "vertical" : "horizontal"}
        className="relative isolate flex h-10 w-full items-center gap-0.5 rounded-lg border border-sidebar-border/80 bg-sidebar-row-hover/40 p-0.5"
      >
        <SlidingTabIndicator variant="compact" />
        {modes.map((category, index) => {
          const Icon = icons[category];
          const selected = mode === category;
          return (
            <SidebarCompactTooltip key={category} label={labels[category]}>
              <button
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                data-testid={`sidebar-view-mode-${category}`}
                data-track={`sidebar.view_mode.${category}`}
                onClick={() => setMode(category)}
                onKeyDown={(event) => {
                  if (event.altKey || event.ctrlKey || event.metaKey) return;
                  const target =
                    event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? modes.length - 1
                        : event.key === (compact ? "ArrowDown" : "ArrowRight")
                          ? (index + 1) % modes.length
                          : event.key === (compact ? "ArrowUp" : "ArrowLeft")
                            ? (index + modes.length - 1) % modes.length
                            : -1;
                  const next = modes[target];
                  if (!next) return;
                  event.preventDefault();
                  const tabs =
                    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                      '[role="tab"]',
                    );
                  tabs?.[target]?.focus();
                  setMode(next);
                }}
                className={cn(
                  "relative z-1 inline-flex min-w-0 cursor-pointer items-center justify-center gap-1 rounded-md text-xs whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  "h-full flex-1 px-1",
                  selected
                    ? "bg-background font-medium text-sidebar-foreground shadow-2xs in-[[data-sliding-indicator-ready]]:bg-transparent in-[[data-sliding-indicator-ready]]:shadow-none"
                    : "text-sidebar-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-row-hover",
                )}
              >
                <Icon aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate in-[[data-sidebar-compact=true]]:sr-only">
                  {labels[category]}
                </span>
                <TabStatusBadge category={category} counts={counts[category]} />
              </button>
            </SidebarCompactTooltip>
          );
        })}
      </div>
    </SidebarMenuItem>
  );
}
