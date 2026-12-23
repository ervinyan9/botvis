import { useRef, useState, type ReactNode } from "react";
import { Button } from "~/components/ui/button";
import { useBotvisText } from "../i18n.ts";

const PAGE_SIZE = 24;

export function BotSettingsList<Item>({
  items,
  className,
  children,
}: {
  items: readonly Item[];
  className: string;
  children: (item: Item) => ReactNode;
}) {
  const t = useBotvisText();
  const [requestedPage, setPage] = useState(0);
  const start = useRef<HTMLDivElement>(null);
  const lastPage = Math.max(0, Math.ceil(items.length / PAGE_SIZE) - 1);
  const page = Math.min(requestedPage, lastPage);
  const offset = page * PAGE_SIZE;
  const goTo = (next: number) => {
    setPage(next);
    start.current?.focus({ preventScroll: true });
    start.current?.scrollIntoView({ block: "start" });
  };
  const controls = lastPage > 0 && (
    <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground">
      <span className="mr-auto tabular-nums">
        {offset + 1}–{Math.min(offset + PAGE_SIZE, items.length)} / {items.length}
      </span>
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={page === 0}
        onClick={() => goTo(page - 1)}
      >
        {t("Previous", "上一页")}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={page === lastPage}
        onClick={() => goTo(page + 1)}
      >
        {t("Next", "下一页")}
      </Button>
    </div>
  );
  return (
    <div ref={start} tabIndex={-1} className="scroll-mt-3 space-y-3 outline-none">
      {controls}
      <div className={className}>{items.slice(offset, offset + PAGE_SIZE).map(children)}</div>
      {controls}
    </div>
  );
}
