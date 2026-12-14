import { useCallback, useId, useRef, useState } from "react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useBotvisText } from "../i18n.ts";

interface SchedulePromptPreviewProps {
  readonly prompt: string;
  readonly label?: string;
  readonly className?: string;
  readonly boxClassName?: string;
}

export function SchedulePromptPreview({
  prompt,
  label,
  className,
  boxClassName,
}: SchedulePromptPreviewProps) {
  const t = useBotvisText();
  const contentId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  const attachObserver = useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node;
      if (!node || expanded) return;
      const targets: Element[] = contentRef.current ? [node, contentRef.current] : [node];
      return observeResize(targets, () => {
        setOverflowing(node.scrollHeight > node.clientHeight + 2);
      });
    },
    [expanded],
  );

  const showToggle = overflowing || expanded;
  const toggleButton = showToggle ? (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
      aria-expanded={expanded}
      aria-controls={contentId}
      onClick={() => {
        if (expanded) containerRef.current?.scrollIntoView({ block: "nearest" });
        setExpanded((prev) => !prev);
      }}
    >
      {expanded ? (
        <>
          <ChevronUpIcon className="size-3.5" />
          {t("Collapse", "收起")}
        </>
      ) : (
        <>
          <ChevronDownIcon className="size-3.5" />
          {t("Expand", "展开全部")}
        </>
      )}
    </Button>
  ) : null;

  return (
    <div className={cn(label ? "space-y-2" : "space-y-1", className)}>
      {label ? (
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-foreground">{label}</h3>
          {toggleButton}
        </div>
      ) : null}
      <div
        ref={attachObserver}
        id={contentId}
        className={cn(
          "rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs leading-relaxed text-foreground",
          !expanded && "max-h-[clamp(9rem,28dvh,16rem)] overflow-y-auto",
          boxClassName,
        )}
      >
        <p ref={contentRef} className="whitespace-pre-wrap break-words">
          {prompt}
        </p>
      </div>
      {!label && toggleButton ? <div className="flex justify-end">{toggleButton}</div> : null}
    </div>
  );
}
