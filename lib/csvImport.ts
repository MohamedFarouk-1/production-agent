import type { FactoryOrder } from "@/types/production";

export type FactoryOrderInsertRow = {
  row_number: number;
  order_date: string;
  customer_code: string;
  item_name: string;
  quantity_required: number;
  quantity_produced: number;
  quantity_remaining: number;
  available_on_ground: number | null;
  status: "open" | "completed";
};

export const productionCsvColumns = [
  "مسلسل",
  "تاريخ الطلبية",
  "كود العميل",
  "الصنف",
  "الكمية المطلوبة",
  "المنفذ حتى تاريخه",
  "المتبقي",
  "المتاح على الأرض",
];

export type CsvImportDiagnostics = {
  detectedHeaderRowNumber: number | null;
  rawHeaders: string[];
  normalizedHeaders: string[];
  detectedColumns: string[];
  missingColumns: string[];
  parsedRowCount: number;
  skippedRowsCount: number;
  skippedFooterRowsCount: number;
  parseErrorRowNumber: number | null;
  parseErrorReason: string | null;
};

const csvColumnAliases: Record<string, string[]> = {
  مسلسل: ["مسلسل", "رقم", "رقم الطلب", "م"],
  "تاريخ الطلبية": ["تاريخ الطلبية", "تاريخ الطلب", "التاريخ"],
  "كود العميل": ["كود العميل", "العميل", "كود عميل"],
  الصنف: ["الصنف", "الصـــــــنف", "صنف", "اسم الصنف"],
  "الكمية المطلوبة": [
    "الكمية المطلوبة",
    "الكميه المطلوبه",
    "الكميه المطلوبة",
    "الكمية المطلوبه",
    "الكمـيه المـطلوبة",
    "كمية مطلوبة",
  ],
  "المنفذ حتى تاريخه": [
    "المنفذ حتى تاريخه",
    "المـنفذ حتى تاريخه",
    "المنفذ",
    "منفذ",
    "تم التنفيذ",
  ],
  المتبقي: ["المتبقي", "المـتـبقــي", "الباقي", "متبقي"],
  "المتاح على الأرض": [
    "المتاح على الأرض",
    "المتاح على الارض",
    "المتاح علي الارض",
    "متاح على الأرض",
    "متاح على الارض",
    "متاح علي الارض",
    "متاح",
  ],
};

export function parseProductionCsv(csvText: string):
  | { ok: true; orders: FactoryOrder[]; diagnostics: CsvImportDiagnostics }
  | { ok: false; message: string; diagnostics: CsvImportDiagnostics } {
  const rows = parseCsvRows(csvText.trim());
  const emptyDiagnostics = {
    detectedHeaderRowNumber: null,
    rawHeaders: [],
    normalizedHeaders: [],
    detectedColumns: [],
    missingColumns: productionCsvColumns,
    parsedRowCount: 0,
    skippedRowsCount: 0,
    skippedFooterRowsCount: 0,
    parseErrorRowNumber: null,
    parseErrorReason: null,
  };

  if (rows.length < 2) {
    return {
      ok: false,
      message: "CSV must include headers and at least one row.",
      diagnostics: emptyDiagnostics,
    };
  }

  const headerCandidate = detectHeaderRow(rows);
  const bestCandidate = headerCandidate.bestCandidate;
  const headerMatches = bestCandidate.headerMatches;
  const detectedColumns = Array.from(headerMatches.keys());
  const missingColumns = productionCsvColumns.filter(
    (column) => !headerMatches.has(column),
  );
  const diagnostics = {
    detectedHeaderRowNumber:
      bestCandidate.rowIndex === null ? null : bestCandidate.rowIndex + 1,
    rawHeaders: bestCandidate.rawHeaders,
    normalizedHeaders: bestCandidate.normalizedHeaders,
    detectedColumns,
    missingColumns,
    parsedRowCount: 0,
    skippedRowsCount: 0,
    skippedFooterRowsCount: 0,
    parseErrorRowNumber: null,
    parseErrorReason: null,
  };

  if (!headerCandidate.detected) {
    return {
      ok: false,
      message:
        detectedColumns.length === 0
          ? "لم يتم التعرف على أعمدة الملف. تأكد أن أول صف يحتوي على أسماء الأعمدة."
          : "Could not detect a complete header row. The first 10 rows must include at least 5 required columns.",
      diagnostics,
    };
  }

  if (missingColumns.length > 0) {
    return {
      ok: false,
      message: `Missing required columns: ${missingColumns.join(", ")}`,
      diagnostics,
    };
  }
  const orders: FactoryOrder[] = [];
  const dataRows = rows.slice(headerCandidate.detected.rowIndex + 1);
  let skippedRowsCount = 0;
  let skippedFooterRowsCount = 0;

  for (const [rowIndex, row] of dataRows.entries()) {
    if (row.every((cell) => cell.trim() === "")) {
      skippedRowsCount += 1;
      continue;
    }

    if (isTotalRow(row)) {
      skippedRowsCount += 1;
      skippedFooterRowsCount += 1;
      continue;
    }

    const csvRowNumber = headerCandidate.detected.rowIndex + rowIndex + 2;
    const orderDate = normalizeDateOnly(
      getCsvValue(row, headerMatches, "تاريخ الطلبية"),
    );
    const customerCode = getCsvValue(row, headerMatches, "كود العميل");
    const itemName = getCsvValue(row, headerMatches, "الصنف");
    const rowNumber = parseRequiredNumber(
      getCsvValue(row, headerMatches, "مسلسل"),
      csvRowNumber,
      "مسلسل",
    );
    const quantityRequired = parseRequiredNumber(
      getCsvValue(row, headerMatches, "الكمية المطلوبة"),
      csvRowNumber,
      "الكمية المطلوبة",
    );
    const quantityProduced = parseBlankAsZeroNumber(
      getCsvValue(row, headerMatches, "المنفذ حتى تاريخه"),
      csvRowNumber,
      "المنفذ حتى تاريخه",
    );
    const quantityRemaining = parseRequiredNumber(
      getCsvValue(row, headerMatches, "المتبقي"),
      csvRowNumber,
      "المتبقي",
    );
    const parseErrorReason = getParseErrorReason({
      rowNumber,
      orderDate,
      customerCode,
      itemName,
      quantityRequired,
      quantityProduced,
      quantityRemaining,
    });

    if (parseErrorReason) {
      return {
        ok: false,
        message: `CSV row ${csvRowNumber} could not be imported: ${parseErrorReason}`,
        diagnostics: {
          ...diagnostics,
          parsedRowCount: orders.length,
          skippedRowsCount,
          skippedFooterRowsCount,
          parseErrorRowNumber: csvRowNumber,
          parseErrorReason,
        },
      };
    }

    orders.push({
      rowNumber: rowNumber as number,
      orderDate,
      customerCode,
      itemName,
      quantityRequired: quantityRequired as number,
      quantityProduced: quantityProduced as number,
      quantityRemaining: quantityRemaining as number,
      availableOnGround: parseOptionalNumber(
        getCsvValue(row, headerMatches, "المتاح على الأرض"),
      ),
    });
  }

  return orders.length > 0
    ? {
        ok: true,
        orders,
        diagnostics: {
          ...diagnostics,
          parsedRowCount: orders.length,
          skippedRowsCount,
          skippedFooterRowsCount,
        },
      }
    : {
        ok: false,
        message: "No usable rows were found in the CSV.",
        diagnostics: {
          ...diagnostics,
          skippedRowsCount,
          skippedFooterRowsCount,
        },
      };
}

export function parseCsvRows(csvText: string) {
  const rows: string[][] = [];
  let currentCell = "";
  let currentRow: string[] = [];
  let insideQuotes = false;

  for (let index = 0; index < csvText.length; index += 1) {
    const character = csvText[index];
    const nextCharacter = csvText[index + 1];

    if (character === '"' && insideQuotes && nextCharacter === '"') {
      currentCell += '"';
      index += 1;
      continue;
    }

    if (character === '"') {
      insideQuotes = !insideQuotes;
      continue;
    }

    if (character === "," && !insideQuotes) {
      currentRow.push(currentCell.trim());
      currentCell = "";
      continue;
    }

    if ((character === "\n" || character === "\r") && !insideQuotes) {
      if (character === "\r" && nextCharacter === "\n") {
        index += 1;
      }

      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
      continue;
    }

    currentCell += character;
  }

  currentRow.push(currentCell.trim());
  rows.push(currentRow);
  return rows;
}

export function mapOrderToInsertRow(order: FactoryOrder): FactoryOrderInsertRow {
  return {
    row_number: order.rowNumber,
    order_date: order.orderDate,
    customer_code: order.customerCode,
    item_name: order.itemName,
    quantity_required: order.quantityRequired,
    quantity_produced: order.quantityProduced,
    quantity_remaining: order.quantityRemaining,
    available_on_ground: order.availableOnGround ?? null,
    status: order.quantityRemaining > 0 ? "open" : "completed",
  };
}

function getCsvValue(
  row: string[],
  columnIndex: Map<string, number>,
  column: string,
) {
  return row[columnIndex.get(column) ?? -1]?.trim() ?? "";
}

function buildHeaderMatches(headers: string[]) {
  const normalizedHeaderIndex = new Map(
    headers.map((header, index) => [normalizeHeader(header), index] as const),
  );
  const matches = new Map<string, number>();

  for (const requiredColumn of productionCsvColumns) {
    const aliases = csvColumnAliases[requiredColumn] ?? [requiredColumn];
    const matchedAlias = aliases.find((alias) =>
      normalizedHeaderIndex.has(normalizeHeader(alias)),
    );

    if (matchedAlias) {
      matches.set(
        requiredColumn,
        normalizedHeaderIndex.get(normalizeHeader(matchedAlias)) ?? -1,
      );
    }
  }

  return matches;
}

function detectHeaderRow(rows: string[][]) {
  const candidates = rows.slice(0, 10).map((row, rowIndex) => {
    const rawHeaders = row.map((header) => cleanHeader(header));
    const normalizedHeaders = rawHeaders.map((header) => normalizeHeader(header));
    const headerMatches = buildHeaderMatches(rawHeaders);

    return {
      rowIndex,
      rawHeaders,
      normalizedHeaders,
      headerMatches,
      score: headerMatches.size,
    };
  });
  const emptyCandidate = {
    rowIndex: null,
    rawHeaders: [],
    normalizedHeaders: [],
    headerMatches: new Map<string, number>(),
    score: 0,
  };
  const bestCandidate = candidates.reduce<
    (typeof candidates)[number] | typeof emptyCandidate
  >(
    (best, candidate) => (candidate.score > best.score ? candidate : best),
    emptyCandidate,
  );
  const detected =
    bestCandidate.rowIndex !== null && bestCandidate.score >= 5
      ? bestCandidate
      : null;

  return {
    detected,
    bestCandidate,
  };
}

function cleanHeader(header: string) {
  return header.replace(/^\uFEFF/, "").trim();
}

function normalizeHeader(header: string) {
  return header
    .replace(/[\u200B-\u200D\uFEFF\u2060]/g, "")
    .replace(/ـ/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/على/g, "علي")
    .replace(/ى/g, "ي")
    .replace(/الأرض/g, "الارض")
    .replace(/أرض/g, "ارض")
    .replace(/\s+/g, " ")
    .trim();
}

function isTotalRow(row: string[]) {
  return row.some((cell) => {
    const normalizedCell = normalizeHeader(cell)
      .replace(/[:：]/g, "")
      .toLowerCase();

    return (
      normalizedCell === "الاجمالي" ||
      normalizedCell === "اجمالي" ||
      normalizedCell === "total"
    );
  });
}

function normalizeDateOnly(value: string) {
  const trimmedValue = normalizeDigits(value.trim());
  const isoMatch = trimmedValue.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);

  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  const slashMatch = trimmedValue.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);

  if (slashMatch) {
    const [, day, month, year] = slashMatch;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  return trimmedValue;
}

function parseRequiredNumber(value: string, rowNumber: number, column: string) {
  const parsed = parseOptionalNumber(value);

  if (parsed === null) {
    console.warn(`Could not parse ${column} on CSV row ${rowNumber}.`);
  }

  return parsed;
}

function parseBlankAsZeroNumber(
  value: string,
  rowNumber: number,
  column: string,
) {
  if (value.trim() === "") {
    return 0;
  }

  return parseRequiredNumber(value, rowNumber, column);
}

function getParseErrorReason({
  rowNumber,
  orderDate,
  customerCode,
  itemName,
  quantityRequired,
  quantityProduced,
  quantityRemaining,
}: {
  rowNumber: number | null;
  orderDate: string;
  customerCode: string;
  itemName: string;
  quantityRequired: number | null;
  quantityProduced: number | null;
  quantityRemaining: number | null;
}) {
  if (rowNumber === null) {
    return "مسلسل is required and must be a number.";
  }

  if (!orderDate) {
    return "تاريخ الطلبية is required.";
  }

  if (!customerCode) {
    return "كود العميل is required.";
  }

  if (!itemName) {
    return "الصنف is required.";
  }

  if (quantityRequired === null) {
    return "الكمية المطلوبة is required and must be a number.";
  }

  if (quantityProduced === null) {
    return "المنفذ حتى تاريخه must be blank or a number.";
  }

  if (quantityRemaining === null) {
    return "المتبقي is required and must be a number.";
  }

  return null;
}

export function parseOptionalNumber(value: string) {
  const normalized = normalizeNumberText(value);

  if (!normalized) {
    return null;
  }

  const parsed = Number(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

// Quantities are already tons. Commas are only separators; no kg conversion.
function normalizeNumberText(value: string) {
  return normalizeDigits(value.trim())
    .replace(/,/g, "")
    .replace(/،/g, "")
    .replace(/\s/g, "");
}

function normalizeDigits(value: string) {
  const arabicDigits = "٠١٢٣٤٥٦٧٨٩";
  const persianDigits = "۰۱۲۳۴۵۶۷۸۹";

  return value
    .replace(/[٠-٩]/g, (digit) => String(arabicDigits.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(persianDigits.indexOf(digit)));
}
