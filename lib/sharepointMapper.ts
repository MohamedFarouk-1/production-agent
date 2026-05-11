import {
  parseOptionalNumber,
  productionCsvColumns,
} from "@/lib/csvImport";
import type { SharePointExcelRow } from "@/lib/sharepointTypes";
import type { FactoryOrder } from "@/types/production";

export function validateSharePointColumns(columns: string[]) {
  return productionCsvColumns.filter((column) => !columns.includes(column));
}

export function mapSharePointRowToFactoryOrder(
  row: SharePointExcelRow,
): FactoryOrder {
  return {
    rowNumber: parseRequiredNumber(row["مسلسل"]),
    orderDate: toText(row["تاريخ الطلبية"]),
    customerCode: toText(row["كود العميل"]),
    itemName: toText(row["الصنف"]),
    quantityRequired: parseRequiredNumber(row["الكمية المطلوبة"]),
    quantityProduced: parseRequiredNumber(row["المنفذ حتى تاريخه"]),
    quantityRemaining: parseRequiredNumber(row["المتبقي"]),
    availableOnGround: parseOptionalNumber(toText(row["المتاح على الأرض"])),
  };
}

function parseRequiredNumber(value: SharePointExcelRow[string]) {
  const parsed = parseOptionalNumber(toText(value));
  return parsed ?? 0;
}

function toText(value: SharePointExcelRow[string]) {
  return value === null || value === undefined ? "" : String(value).trim();
}
