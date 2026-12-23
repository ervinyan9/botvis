import type { ThreadListV2Status } from "./threadListV2";

export function shouldRecedeThreadRow(_input: {
  readonly status: ThreadListV2Status;
  readonly selected: boolean;
}): boolean {
  // Running and waiting sessions must remain full-contrast so they match
  // the Projects view and never look disabled or archived.
  return false;
}

export interface ThreadRowTitlePresentation {
  readonly colorClassName: string;
  readonly bold: boolean;
}

export function resolveThreadRowTitlePresentation(input: {
  readonly status: ThreadListV2Status;
  readonly isActive: boolean;
  readonly isUnread: boolean;
  readonly showsWoke?: boolean;
  readonly selected?: boolean;
  readonly foregroundClassName: string;
  readonly mutedForegroundClassName: string;
  readonly selectedForegroundClassName?: string;
}): ThreadRowTitlePresentation {
  if (input.selected) {
    return {
      colorClassName: input.selectedForegroundClassName ?? input.foregroundClassName,
      bold: true,
    };
  }

  switch (input.status) {
    case "failed":
      return {
        colorClassName: "text-adaptive-red-700-300",
        bold: true,
      };
    case "approval":
    case "limited":
      return {
        colorClassName: "text-adaptive-amber-700-300",
        bold: true,
      };
    case "input":
      return {
        colorClassName: "text-adaptive-indigo-600-300",
        bold: true,
      };
    case "request":
      return {
        colorClassName: "text-adaptive-fuchsia-600-300",
        bold: true,
      };
    case "working":
    case "waiting":
      return {
        colorClassName: input.foregroundClassName,
        bold: true,
      };
    case "ready":
      if (input.isActive || input.isUnread || input.showsWoke) {
        return {
          colorClassName: input.foregroundClassName,
          bold: true,
        };
      }
      return {
        colorClassName: input.mutedForegroundClassName,
        bold: false,
      };
  }
}
