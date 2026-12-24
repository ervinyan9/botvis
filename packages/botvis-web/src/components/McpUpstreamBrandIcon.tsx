import { memo } from "react";

import type { McpConnectorUpstreamService, McpUpstreamBrandKey } from "@botvis/contracts";
import { cn } from "~/lib/utils";

export const McpUpstreamBrandIcon = memo(function McpUpstreamBrandIcon(props: {
  readonly brand: McpUpstreamBrandKey;
  readonly className?: string | undefined;
}) {
  const { brand, className } = props;

  switch (brand) {
    case "openai":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          className={cn("size-3.5 shrink-0 text-foreground", className)}
          aria-hidden
        >
          <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365 2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5Z" />
        </svg>
      );

    case "anthropic":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#D97757" fillOpacity="0.16" />
          <path
            d="M12 5.2v13.6M5.2 12h13.6M7.2 7.2l9.6 9.6M16.8 7.2l-9.6 9.6"
            stroke="#D97757"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );

    case "google":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <path
            d="M12 2.2c.5 4.8 4.4 8.7 9.8 9.8-5.4 1.1-9.3 5-9.8 9.8-.5-4.8-4.4-8.7-9.8-9.8 5.4-1.1 9.3-5 9.8-9.8Z"
            fill="#4285F4"
          />
        </svg>
      );

    case "minimax":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#E84B5F" fillOpacity="0.16" />
          <path
            d="M6.2 15.8V9.2c0-.9 1.1-1.3 1.7-.7l3.3 3.7c.4.4 1.2.4 1.6 0l3.3-3.7c.6-.6 1.7-.2 1.7.7v6.6"
            stroke="#E84B5F"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "yinziai":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#7C3AED" />
          <rect x="6.5" y="10" width="2.1" height="4" rx="1.05" fill="#FFFFFF" />
          <rect x="10.95" y="6.5" width="2.1" height="11" rx="1.05" fill="#FFFFFF" />
          <rect x="15.4" y="8.8" width="2.1" height="6.4" rx="1.05" fill="#DDD6FE" />
        </svg>
      );

    case "botvis":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#2563EB" />
          <rect x="7" y="8.5" width="10" height="7.5" rx="2.5" fill="#FFFFFF" />
          <circle cx="10.2" cy="12.2" r="1.2" fill="#2563EB" />
          <circle cx="13.8" cy="12.2" r="1.2" fill="#2563EB" />
          <path d="M12 5.5v2.5" stroke="#BFDBFE" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );

    case "feishu":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <path d="M4.5 5.2 13.8 11l-3.4 4.2L4.5 9.8V5.2Z" fill="#00D6B9" />
          <path d="M19.5 6.8 10.4 15.2l-3.9 3.6 9.4-2.2 3.6-9.8Z" fill="#3370FF" />
          <path d="M10.4 15.2 13.8 11l5.7-4.2-9.1 8.4Z" fill="#1456F0" />
        </svg>
      );

    case "douyin":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#111827" />
          <path
            d="M14.2 6.2v7.6a3.2 3.2 0 1 1-2.4-3.1"
            stroke="#25F4EE"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            transform="translate(-0.7 -0.4)"
          />
          <path
            d="M14.2 6.2c.6 1.8 2 3 3.8 3.2"
            stroke="#FE2C55"
            strokeWidth="2.1"
            strokeLinecap="round"
            transform="translate(0.5 0.4)"
          />
          <path
            d="M14.2 6.2v7.6a3.2 3.2 0 1 1-2.4-3.1M14.2 6.2c.6 1.8 2 3 3.8 3.2"
            stroke="#FFFFFF"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "tiktok":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#0F172A" />
          <path
            d="M13.8 6v8a3 3 0 1 1-2.2-2.9"
            stroke="#25F4EE"
            strokeWidth="2"
            strokeLinecap="round"
            transform="translate(-0.6 -0.3)"
          />
          <path
            d="M13.8 6c.7 1.9 2.1 3 3.9 3.2"
            stroke="#FE2C55"
            strokeWidth="2"
            strokeLinecap="round"
            transform="translate(0.6 0.3)"
          />
          <path
            d="M13.8 6v8a3 3 0 1 1-2.2-2.9M13.8 6c.7 1.9 2.1 3 3.9 3.2"
            stroke="#FFFFFF"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );

    case "youtube":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="4.8" width="20" height="14.4" rx="4.2" fill="#FF0000" />
          <path d="M10 9.1 15.6 12 10 14.9V9.1Z" fill="#FFFFFF" />
        </svg>
      );

    case "xiaohongshu":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#FF2442" />
          <path
            d="M7.2 8.8h9.6M7.2 12.2h6.8M7.2 15.6h8.4"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </svg>
      );

    case "instagram":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="#E1306C" />
          <rect
            x="6.5"
            y="6.5"
            width="11"
            height="11"
            rx="3.2"
            stroke="#FFFFFF"
            strokeWidth="1.7"
          />
          <circle cx="12" cy="12" r="2.6" stroke="#FFFFFF" strokeWidth="1.7" />
          <circle cx="15.3" cy="8.7" r="0.9" fill="#FFFFFF" />
        </svg>
      );

    case "tikhub":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#0284C7" />
          <circle cx="12" cy="12" r="2.2" fill="#FFFFFF" />
          <circle cx="7.5" cy="8" r="1.4" fill="#BAE6FD" />
          <circle cx="16.5" cy="8" r="1.4" fill="#BAE6FD" />
          <circle cx="12" cy="17.2" r="1.4" fill="#BAE6FD" />
          <path
            d="M8.6 9l2.2 2M15.4 9l-2.2 2M12 14.2v1.8"
            stroke="#FFFFFF"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );

    case "plausible":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#5850EC" />
          <path
            d="M7 16.5V11a4.5 4.5 0 0 1 9 0c0 2.5-2 4.5-4.5 4.5H9.5"
            stroke="#FFFFFF"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "cloudflare":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <path
            d="M7.5 17.5h9.8a3.2 3.2 0 0 0 .4-6.4 4.8 4.8 0 0 0-9.3-1.1 3.6 3.6 0 0 0-.9 7.5Z"
            fill="#F38020"
          />
          <path
            d="M16.5 17.5h2.2a2 2 0 0 0 0-4h-1.1"
            stroke="#FBAE40"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );

    case "github":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          className={cn("size-3.5 shrink-0 text-foreground", className)}
          aria-hidden
        >
          <path d="M12 2.2a9.8 9.8 0 0 0-3.1 19.1c.5.1.7-.2.7-.5v-1.8c-2.8.6-3.4-1.2-3.4-1.2-.5-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.7 1a9.4 9.4 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9v2.7c0 .3.2.6.7.5A9.8 9.8 0 0 0 12 2.2Z" />
        </svg>
      );

    case "cnb":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <path d="M12 2.5 20.2 7.2v9.6L12 21.5 3.8 16.8V7.2L12 2.5Z" fill="#0052D9" />
          <path d="M12 7.5 16 9.8v4.4L12 16.5 8 14.2V9.8L12 7.5Z" fill="#FFFFFF" />
        </svg>
      );

    case "jianying":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#18181B" />
          <path
            d="M7 8.2 17 15.8M17 8.2 7 15.8"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <circle cx="12" cy="12" r="1.6" fill="#FE2C55" />
        </svg>
      );

    case "imgto":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#10B981" />
          <rect x="6" y="7" width="12" height="10" rx="2" stroke="#FFFFFF" strokeWidth="1.7" />
          <circle cx="9.6" cy="10.4" r="1.2" fill="#FFFFFF" />
          <path
            d="M7.5 15.5 11 12l2.2 2.2 1.8-1.6 1.8 2.9"
            stroke="#FFFFFF"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "playwright":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0", className)}
          aria-hidden
        >
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#2EAD33" fillOpacity="0.16" />
          <path
            d="M5.5 7.5c2.2-.8 4.4-.8 6.5 0v5.2c0 2.2-1.4 3.8-3.25 4.3-1.85-.5-3.25-2.1-3.25-4.3V7.5Z"
            fill="#2EAD33"
          />
          <path
            d="M12.5 8.5c2-.7 4-.7 6 0v4.8c0 2-1.3 3.5-3 4-1.7-.5-3-2-3-4V8.5Z"
            fill="#E2574C"
          />
        </svg>
      );

    case "notion":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0 text-foreground", className)}
          aria-hidden
        >
          <rect
            x="3"
            y="3"
            width="18"
            height="18"
            rx="3.5"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <path
            d="M8.5 16V8l7 8V8"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "custom":
    default:
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={cn("size-3.5 shrink-0 text-muted-foreground", className)}
          aria-hidden
        >
          <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="1.7" />
          <circle cx="12" cy="12" r="3" fill="currentColor" fillOpacity="0.45" />
        </svg>
      );
  }
});

export function McpUpstreamServiceBadge(props: {
  readonly service: McpConnectorUpstreamService;
  readonly locale: "en" | "zh";
  readonly size?: "xs" | "sm" | undefined;
  readonly className?: string | undefined;
}) {
  const { service, locale, size = "xs", className } = props;
  const label = locale === "zh" ? service.nameZh || service.name : service.name;
  return (
    <span
      data-mcp-upstream-brand={service.brand}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border border-border/75 bg-background font-medium text-foreground shadow-2xs",
        size === "sm" ? "px-2 py-0.5 text-xs" : "px-1.5 py-0.5 text-[10px]",
        className,
      )}
    >
      <McpUpstreamBrandIcon
        brand={service.brand}
        className={size === "sm" ? "size-3.5" : "size-3"}
      />
      <span className="truncate">{label}</span>
    </span>
  );
}
