import type {
  CodexAccountImportItemResult,
  ProviderImportCodexAccountsResult,
} from "@t3tools/contracts";
import type {
  CodexAccountImportParseErrorCode,
  CodexAccountImportRawSource,
} from "@t3tools/shared/codexAccountImport";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  FileJsonIcon,
  MailIcon,
  RefreshCwIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useId, useRef, type ChangeEvent, type DragEvent } from "react";
import { T, useGT, Var } from "gt-react";

import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Textarea } from "../ui/textarea";
import type { CodexJsonImportPreviewItem } from "./CodexJsonImportSection.logic";

export interface LoadedJsonFile extends CodexAccountImportRawSource {
  readonly id: string;
  readonly name: string;
}

function localizedParseError(
  code: CodexAccountImportParseErrorCode,
  fallback: string,
  gt: ReturnType<typeof useGT>,
): string {
  switch (code) {
    case "invalid_json":
      return gt("Invalid JSON syntax.");
    case "unsupported_format":
      return gt("Unrecognized Codex credential JSON format.");
    case "unsupported_platform":
      return gt("Unsupported platform (expected OpenAI / Codex).");
    case "missing_access_token":
      return gt("Missing access_token.");
    case "expired_without_refresh_token":
      return gt("Access token is expired and no refresh_token is provided.");
    default:
      return fallback;
  }
}

function resultRowStatusBadge(item: CodexAccountImportItemResult, gt: ReturnType<typeof useGT>) {
  switch (item.status) {
    case "created":
      return (
        <Badge variant="success" size="sm">
          {gt("Created")}
        </Badge>
      );
    case "updated":
      return (
        <Badge variant="info" size="sm">
          {gt("Updated")}
        </Badge>
      );
    case "failed":
      return (
        <Badge variant="error" size="sm">
          {gt("Failed")}
        </Badge>
      );
  }
}

interface CodexJsonImportSectionProps {
  readonly files: ReadonlyArray<LoadedJsonFile>;
  readonly pastedText: string;
  readonly previewItems: ReadonlyArray<CodexJsonImportPreviewItem>;
  readonly selectedRowIds: ReadonlySet<string>;
  readonly selectionMode?: "multiple" | "single";
  readonly isImporting: boolean;
  readonly result: ProviderImportCodexAccountsResult | null;
  readonly onAddFiles: (files: ReadonlyArray<LoadedJsonFile>) => void;
  readonly onRemoveFile: (id: string) => void;
  readonly onPastedTextChange: (value: string) => void;
  readonly onToggleRow: (rowId: string, checked: boolean) => void;
  readonly onToggleSelectAll?: () => void;
  readonly onClearAll: () => void;
}

async function readFilesList(
  fileList: FileList | ReadonlyArray<File>,
  nextId: () => number,
): Promise<LoadedJsonFile[]> {
  const files = Array.from(fileList);
  const loaded: LoadedJsonFile[] = [];
  for (const file of files) {
    const content = await file.text();
    loaded.push({
      id: `${file.name}:${file.size}:${file.lastModified}:${nextId()}`,
      name: file.name,
      content,
    });
  }
  return loaded;
}

export function CodexJsonImportSection({
  files,
  pastedText,
  previewItems,
  selectedRowIds,
  selectionMode = "multiple",
  isImporting,
  result,
  onAddFiles,
  onRemoveFile,
  onPastedTextChange,
  onToggleRow,
  onToggleSelectAll,
  onClearAll,
}: CodexJsonImportSectionProps) {
  const gt = useGT();
  const fileInputId = useId();
  const pasteTextareaId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileSequenceRef = useRef(0);
  const nextFileId = () => {
    fileSequenceRef.current += 1;
    return fileSequenceRef.current;
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const list = event.target.files;
    if (!list || list.length === 0) return;
    const loaded = await readFilesList(list, nextFileId);
    event.target.value = "";
    if (loaded.length > 0) {
      onAddFiles(loaded);
    }
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (isImporting) return;
    const dropped = event.dataTransfer.files;
    if (!dropped || dropped.length === 0) return;
    const loaded = await readFilesList(dropped, nextFileId);
    if (loaded.length > 0) {
      onAddFiles(loaded);
    }
  };

  if (result !== null) {
    const keyCounts = new Map<string, number>();
    const keyedResultItems = result.items.map((item, position) => {
      const baseKey = [
        item.status,
        item.instanceId ?? "",
        item.accountId ?? "",
        item.email ?? "",
        item.sourceName ?? "",
        item.error ?? "",
      ].join("\0");
      const seen = keyCounts.get(baseKey) ?? 0;
      keyCounts.set(baseKey, seen + 1);
      return {
        key: seen === 0 ? baseKey : `${baseKey}\0${seen}`,
        order: position + 1,
        item,
      };
    });

    return (
      <div
        className="grid min-w-0 gap-3 rounded-lg border border-border/70 bg-muted/30 p-3"
        aria-label={gt("Codex import summary")}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {result.failed === 0 ? (
              <CheckCircle2Icon aria-hidden className="size-4 text-success-foreground" />
            ) : (
              <AlertCircleIcon aria-hidden className="size-4 text-warning-foreground" />
            )}
            <span className="text-xs font-medium text-foreground">
              <T>Import complete</T>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="success" size="sm">
              {gt("{count} created", { count: result.created })}
            </Badge>
            <Badge variant="info" size="sm">
              {gt("{count} updated", { count: result.updated })}
            </Badge>
            {result.failed > 0 ? (
              <Badge variant="error" size="sm">
                {gt("{count} failed", { count: result.failed })}
              </Badge>
            ) : null}
          </div>
        </div>

        <div className="grid max-h-56 min-w-0 gap-1.5 overflow-x-hidden overflow-y-auto pr-0.5">
          {keyedResultItems.map(({ key, order, item }) => {
            const title =
              item.email ??
              item.displayName ??
              item.accountId ??
              item.sourceName ??
              gt("Account #{index}", { index: order });
            return (
              <div
                key={key}
                className="flex min-w-0 items-start justify-between gap-3 rounded-md border border-border/60 bg-background/80 px-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-foreground">{title}</span>
                    {item.planType ? (
                      <Badge variant="outline" size="sm">
                        {item.planType}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-2xs text-muted-foreground">
                    {item.instanceId ? (
                      <span className="truncate font-mono">{item.instanceId}</span>
                    ) : null}
                    {item.homePath ? (
                      <span className="truncate font-mono">{item.homePath}</span>
                    ) : null}
                    {item.sourceName && item.sourceName !== title ? (
                      <span className="truncate">{item.sourceName}</span>
                    ) : null}
                  </div>
                  {item.error ? (
                    <p className="mt-1 text-2xs text-destructive">{item.error}</p>
                  ) : null}
                </div>
                <div className="shrink-0">{resultRowStatusBadge(item, gt)}</div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const validItems = previewItems.filter((item) => item.kind === "valid");
  const invalidItems = previewItems.filter((item) => item.kind === "invalid");
  const selectedValidCount = validItems.filter((item) => selectedRowIds.has(item.rowId)).length;
  const allValidSelected = validItems.length > 0 && selectedValidCount === validItems.length;

  return (
    <div className="grid min-w-0 gap-3 rounded-lg border border-border/70 bg-muted/30 p-3">
      <div
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => void handleDrop(event)}
        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-border/80 bg-background/60 px-3 py-2.5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <FileJsonIcon aria-hidden className="size-3.5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-medium text-foreground">
              <T>Import Codex JSON credentials</T>
            </div>
            <p className="text-2xs text-muted-foreground">
              <T>Supports GetToken exports, standard auth.json, arrays, and multi-file batches.</T>
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <input
            ref={fileInputRef}
            id={fileInputId}
            type="file"
            accept=".json,application/json"
            multiple
            disabled={isImporting}
            className="sr-only"
            aria-label={gt("Select Codex JSON files")}
            onChange={(event) => void handleFileChange(event)}
          />
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={isImporting}
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadIcon aria-hidden className="size-3.5" />
            <T>Choose JSON files</T>
          </Button>
          {files.length > 0 || pastedText.trim().length > 0 ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              disabled={isImporting}
              onClick={onClearAll}
            >
              <Trash2Icon aria-hidden className="size-3.5" />
              <T>Clear</T>
            </Button>
          ) : null}
        </div>
      </div>

      {files.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {files.map((file) => (
            <Badge key={file.id} variant="secondary" size="sm" className="max-w-full">
              <span className="truncate">{file.name}</span>
              <button
                type="button"
                disabled={isImporting}
                aria-label={gt("Remove {name}", { name: file.name })}
                onClick={() => onRemoveFile(file.id)}
                className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
              >
                <XIcon aria-hidden className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      ) : null}

      <div className="grid gap-1.5">
        <label htmlFor={pasteTextareaId} className="text-2xs font-medium text-muted-foreground">
          <T>Or paste JSON content</T>
        </label>
        <Textarea
          id={pasteTextareaId}
          size="sm"
          rows={3}
          disabled={isImporting}
          value={pastedText}
          onChange={(event) => onPastedTextChange(event.target.value)}
          placeholder={gt("Paste GetToken JSON, auth.json, or a JSON array…")}
        />
      </div>

      {previewItems.length > 0 ? (
        <div className="grid min-w-0 gap-2 border-t border-border/60 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-foreground">
                <T>
                  Preview (<Var>{validItems.length}</Var> ready)
                </T>
              </span>
              {invalidItems.length > 0 ? (
                <Badge variant="error" size="sm">
                  {gt("{count} invalid", { count: invalidItems.length })}
                </Badge>
              ) : null}
            </div>
            {selectionMode !== "single" && validItems.length > 1 && onToggleSelectAll ? (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                disabled={isImporting}
                onClick={onToggleSelectAll}
              >
                {allValidSelected ? gt("Clear selection") : gt("Select all ready")}
              </Button>
            ) : null}
          </div>

          <div className="grid max-h-52 min-w-0 gap-1.5 overflow-x-hidden overflow-y-auto pr-0.5">
            {previewItems.map((item) => {
              if (item.kind === "invalid") {
                return (
                  <div
                    key={item.rowId}
                    className="flex min-w-0 items-start gap-2.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2"
                  >
                    <Checkbox checked={false} disabled className="mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {item.email ?? item.accountId ?? item.sourceName ?? gt("Invalid entry")}
                        </span>
                        <Badge variant="error" size="sm">
                          <T>Invalid</T>
                        </Badge>
                        {item.sourceName && item.sourceName !== (item.email ?? item.accountId) ? (
                          <span className="truncate text-2xs text-muted-foreground">
                            {item.sourceName}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-2xs text-destructive">
                        {localizedParseError(item.code, item.message, gt)}
                      </p>
                    </div>
                  </div>
                );
              }

              const checked = selectedRowIds.has(item.rowId);
              const primaryLabel =
                item.account.email ??
                item.account.accountId ??
                item.account.sourceName ??
                gt("Codex account");

              return (
                <label
                  key={item.rowId}
                  className={cn(
                    "flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md border border-border/60 bg-background/80 px-2.5 py-2 text-left transition-colors hover:bg-background has-data-disabled:cursor-default has-data-disabled:opacity-65",
                  )}
                >
                  <Checkbox
                    checked={checked}
                    disabled={isImporting}
                    onCheckedChange={(next) => onToggleRow(item.rowId, next === true)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex min-w-0 items-center gap-1 truncate text-xs font-medium text-foreground">
                        {item.account.email ? (
                          <MailIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                        ) : null}
                        <span className="truncate">{primaryLabel}</span>
                      </span>
                      {item.account.planType ? (
                        <Badge variant="outline" size="sm">
                          {item.account.planType}
                        </Badge>
                      ) : null}
                      {selectionMode === "single" ? (
                        checked ? (
                          <Badge variant="info" size="sm">
                            <T>Selected</T>
                          </Badge>
                        ) : null
                      ) : item.existingMatch ? (
                        <Badge variant="info" size="sm">
                          <RefreshCwIcon aria-hidden className="size-2.5" />
                          <T>Will update</T>
                        </Badge>
                      ) : (
                        <Badge variant="secondary" size="sm">
                          <T>New</T>
                        </Badge>
                      )}
                      {item.duplicateInBatch ? (
                        <Badge variant="warning" size="sm">
                          <T>Duplicate in batch</T>
                        </Badge>
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-2xs text-muted-foreground">
                      {item.account.sourceName ? (
                        <span className="truncate">{item.account.sourceName}</span>
                      ) : null}
                      {selectionMode !== "single" && item.existingMatch ? (
                        <span className="truncate font-mono">
                          {gt("Updates {instance}", { instance: item.existingMatch.instanceId })}
                        </span>
                      ) : null}
                      {item.account.accessTokenExpired ? (
                        <span className="text-warning-foreground">
                          <T>Access token expired (will refresh)</T>
                        </span>
                      ) : null}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
