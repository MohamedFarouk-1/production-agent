import type { FactoryOrder } from "@/types/production";

export type SharePointConfig = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  siteId: string;
  driveId: string;
  itemId: string;
  tableName: string;
};

export type SharePointExcelRow = Record<string, string | number | null | undefined>;

export type SharePointSyncResult = {
  orders: FactoryOrder[];
  importedCount: number;
  source: "sharepoint";
};
