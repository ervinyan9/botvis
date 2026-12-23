import { Maximize2Icon } from "lucide-react";
import { useCallback, useId, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import { Textarea, type TextareaProps } from "~/components/ui/textarea";
import { useBotvisText } from "../i18n.ts";

export function BotSettingsTextField({
  label,
  ...field
}: Pick<TextareaProps, "value" | "onChange" | "placeholder" | "required"> & { label: string }) {
  const id = useId();
  const t = useBotvisText();
  return (
    <Dialog>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="font-medium text-foreground">
          {label}
        </label>
        <DialogTrigger render={<Button type="button" size="xs" variant="ghost" />}>
          <Maximize2Icon className="size-3" />
          {t("Expand editor", "放大编辑")}
        </DialogTrigger>
      </div>
      <Textarea
        {...field}
        id={id}
        rows={6}
        style={{
          minHeight: "min(6lh + 0.75rem, 24dvh)",
          maxHeight: "min(20rem, 34dvh)",
          overflowY: "auto",
        }}
      />
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <Textarea
            {...field}
            required={false}
            aria-label={label}
            style={{ height: "60dvh", maxHeight: "none", resize: "none" }}
          />
          <div className="flex justify-end">
            <DialogClose render={<Button type="button" size="sm" />}>
              {t("Back to form", "返回表单")}
            </DialogClose>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

export function BotSettingsPreview({ text, title }: { text: string; title: string }) {
  const t = useBotvisText();
  const [clipped, setClipped] = useState(false);
  const measure = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setClipped(
        element.clientHeight > (element.parentElement?.clientHeight ?? element.clientHeight) + 1,
      ),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="min-w-0 space-y-1">
      <div className="max-h-[5lh] overflow-hidden">
        <div ref={measure} className="whitespace-pre-wrap wrap-anywhere">
          {text}
        </div>
      </div>
      {clipped && (
        <Dialog>
          <DialogTrigger
            render={<Button type="button" size="xs" variant="outline" />}
            onClick={(event) => event.stopPropagation()}
          >
            {t("Read full text", "查看全文")}
          </DialogTrigger>
          <DialogPopup className="max-w-3xl" onClick={(event) => event.stopPropagation()}>
            <DialogHeader>
              <DialogTitle>
                <span className="line-clamp-2">{title}</span>
              </DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <div className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
                {text}
              </div>
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      )}
    </div>
  );
}
