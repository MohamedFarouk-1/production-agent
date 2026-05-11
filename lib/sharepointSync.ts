import type {
  SharePointConfig,
  SharePointSyncResult,
} from "@/lib/sharepointTypes";

export function getSharePointConfig(): SharePointConfig | null {
  const {
    MICROSOFT_TENANT_ID,
    MICROSOFT_CLIENT_ID,
    MICROSOFT_CLIENT_SECRET,
    SHAREPOINT_SITE_ID,
    SHAREPOINT_DRIVE_ID,
    SHAREPOINT_ITEM_ID,
    SHAREPOINT_TABLE_NAME,
  } = process.env;

  if (
    !MICROSOFT_TENANT_ID ||
    !MICROSOFT_CLIENT_ID ||
    !MICROSOFT_CLIENT_SECRET ||
    !SHAREPOINT_SITE_ID ||
    !SHAREPOINT_DRIVE_ID ||
    !SHAREPOINT_ITEM_ID ||
    !SHAREPOINT_TABLE_NAME
  ) {
    return null;
  }

  return {
    tenantId: MICROSOFT_TENANT_ID,
    clientId: MICROSOFT_CLIENT_ID,
    clientSecret: MICROSOFT_CLIENT_SECRET,
    siteId: SHAREPOINT_SITE_ID,
    driveId: SHAREPOINT_DRIVE_ID,
    itemId: SHAREPOINT_ITEM_ID,
    tableName: SHAREPOINT_TABLE_NAME,
  };
}

export async function syncSharePointOrders(): Promise<SharePointSyncResult> {
  throw new Error("SharePoint sync is not configured yet.");
}
