import type {
  BotFormCard,
  BotFormCsvImportValue,
  BotFormField,
  BotFormTableColumn,
  BotFormTableRow,
} from "@botvis/contracts";

const VALID_FIELD_TYPES = new Set<BotFormField["type"]>([
  "text",
  "textarea",
  "number",
  "date",
  "select",
  "multi_select",
  "toggle",
  "file_upload",
  "csv_import",
  "data_table",
  "export_action",
]);

export function extractMessageFormCard(
  meta: Record<string, unknown> | undefined,
): BotFormCard | null {
  if (!meta) return null;
  const raw = meta.formCard;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const title = typeof rec.title === "string" ? rec.title.trim() : "";
  const rawFields = Array.isArray(rec.fields) ? rec.fields : [];
  if (!title || rawFields.length === 0) return null;

  const fields: BotFormField[] = [];
  for (let i = 0; i < rawFields.length; i += 1) {
    const item = rawFields[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const f = item as Record<string, unknown>;
    const type =
      typeof f.type === "string" && VALID_FIELD_TYPES.has(f.type as BotFormField["type"])
        ? (f.type as BotFormField["type"])
        : "text";
    const name = typeof f.name === "string" && f.name.trim() ? f.name.trim() : `field_${i + 1}`;
    const label = typeof f.label === "string" && f.label.trim() ? f.label.trim() : name;
    fields.push({
      ...(f as unknown as BotFormField),
      name,
      label,
      type,
    });
  }
  if (fields.length === 0) return null;

  return {
    ...(rec as unknown as BotFormCard),
    id: typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : "form-card",
    title,
    fields,
  };
}

export function detectDelimiter(text: string): "," | "\t" | ";" {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
  const tabs = (firstLine.match(/\t/g) ?? []).length;
  const commas = (firstLine.match(/,/g) ?? []).length;
  const semis = (firstLine.match(/;/g) ?? []).length;
  if (tabs >= commas && tabs >= semis && tabs > 0) return "\t";
  if (semis > commas && semis > 0) return ";";
  return ",";
}

/** RFC-4180 aware CSV/TSV parser supporting quoted values and escaped quotes. */
export function parseDelimitedText(
  rawText: string,
  fileName: string | null = null,
): BotFormCsvImportValue {
  const cleaned = rawText.replace(/^\uFEFF/, "").trim();
  const delimiter = detectDelimiter(cleaned);
  if (!cleaned) {
    return { fileName, delimiter, headers: [], rows: [], totalRows: 0 };
  }

  const parsedRows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!;
    const next = cleaned[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell.trim());
      parsedRows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell.trim());
      parsedRows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    parsedRows.push(row);
  }

  if (parsedRows.length === 0) {
    return { fileName, delimiter, headers: [], rows: [], totalRows: 0 };
  }

  const rawHeaders = parsedRows[0] ?? [];
  const headers = rawHeaders.map((h, idx) => h || `col_${idx + 1}`);
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < parsedRows.length; r += 1) {
    const cells = parsedRows[r]!;
    if (cells.every((c) => c.length === 0)) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      obj[headers[c]!] = cells[c] ?? "";
    }
    rows.push(obj);
  }

  return {
    fileName,
    delimiter,
    headers,
    rows,
    totalRows: rows.length,
  };
}

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function serializeTableToCsv(
  columns: ReadonlyArray<BotFormTableColumn> | undefined,
  rows: ReadonlyArray<Record<string, unknown>>,
): string {
  const resolvedColumns: ReadonlyArray<BotFormTableColumn> =
    columns && columns.length > 0
      ? columns
      : rows.length > 0
        ? Object.keys(rows[0]!).map((key) => ({ key, label: key }))
        : [];
  if (resolvedColumns.length === 0) return "";
  const headerLine = resolvedColumns.map((col) => escapeCsvCell(col.label)).join(",");
  const bodyLines = rows.map((row) =>
    resolvedColumns.map((col) => escapeCsvCell(row[col.key])).join(","),
  );
  return [headerLine, ...bodyLines].join("\n");
}

export function serializeTableToJson(rows: ReadonlyArray<Record<string, unknown>>): string {
  return JSON.stringify(rows, null, 2);
}

export function buildInitialFormValues(card: BotFormCard): Record<string, unknown> {
  if (card.submitted && card.submittedValues) {
    return { ...card.submittedValues };
  }
  const initial: Record<string, unknown> = {};
  for (const field of card.fields) {
    if (field.defaultValue !== undefined) {
      initial[field.name] = field.defaultValue;
      continue;
    }
    switch (field.type) {
      case "toggle":
        initial[field.name] = false;
        break;
      case "multi_select":
      case "data_table":
      case "file_upload":
        initial[field.name] = [];
        break;
      case "number":
        initial[field.name] = "";
        break;
      case "csv_import":
        initial[field.name] = null;
        break;
      case "export_action":
        break;
      default:
        initial[field.name] = "";
        break;
    }
  }
  return initial;
}

export function validateFormValues(
  card: BotFormCard,
  values: Readonly<Record<string, unknown>>,
  isZh: boolean,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of card.fields) {
    if (field.type === "export_action") continue;
    const value = values[field.name];
    if (field.required) {
      const emptyDataTable =
        field.type === "data_table" &&
        !Array.isArray(value) &&
        (typeof value !== "object" ||
          value === null ||
          !Array.isArray((value as { selectedIds?: unknown }).selectedIds) ||
          ((value as { selectedIds?: unknown[] }).selectedIds?.length ?? 0) === 0);
      const empty =
        value === undefined ||
        value === null ||
        (typeof value === "string" && value.trim().length === 0) ||
        (Array.isArray(value) && value.length === 0) ||
        emptyDataTable ||
        (field.type === "csv_import" &&
          (typeof value !== "object" ||
            !Array.isArray((value as BotFormCsvImportValue).rows) ||
            (value as BotFormCsvImportValue).rows.length === 0));
      if (empty) {
        errors[field.name] = isZh ? `请填写「${field.label}」` : `"${field.label}" is required`;
        continue;
      }
    }
    if (field.type === "number" && value !== "" && value !== null && value !== undefined) {
      const num = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(num)) {
        errors[field.name] = isZh ? "请输入有效数字" : "Enter a valid number";
      } else {
        if (field.min !== undefined && num < field.min) {
          errors[field.name] = isZh ? `不能小于 ${field.min}` : `Must be >= ${field.min}`;
        }
        if (field.max !== undefined && num > field.max) {
          errors[field.name] = isZh ? `不能大于 ${field.max}` : `Must be <= ${field.max}`;
        }
      }
    }
  }
  return errors;
}

export function normalizeSubmittedValues(
  card: BotFormCard,
  rawValues: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const field of card.fields) {
    if (field.type === "export_action") continue;
    const value = rawValues[field.name];
    if (field.type === "number") {
      if (value === "" || value === null || value === undefined) {
        normalized[field.name] = null;
      } else {
        const parsed = Number(value);
        normalized[field.name] = Number.isFinite(parsed) ? parsed : value;
      }
      continue;
    }
    if (field.type === "data_table" && Array.isArray(value) && field.rows) {
      const selectedIdSet = new Set(value.map(String));
      const selectedRows = field.rows.filter((row: BotFormTableRow) =>
        selectedIdSet.has(String(row.id)),
      );
      normalized[field.name] = {
        selectedIds: Array.from(selectedIdSet),
        selectedRows,
      };
      continue;
    }
    normalized[field.name] = value;
  }
  return normalized;
}

export function formatFormSubmissionForChat(
  card: BotFormCard,
  submittedValues: Readonly<Record<string, unknown>>,
  isZh: boolean,
): string {
  const header = isZh ? `已提交表单「${card.title}」：` : `Submitted form "${card.title}":`;
  const payload = {
    formId: card.id,
    title: card.title,
    values: submittedValues,
  };
  return `${header}\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``;
}
