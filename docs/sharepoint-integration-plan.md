# SharePoint Excel Integration Plan

## Intended Architecture

- The SharePoint Excel file is the source of truth for the production order list.
- The Excel workbook must contain a proper Excel Table, not random worksheet cells.
- The app will pull rows from that Excel Table using Microsoft Graph.
- Pulled rows will be mapped into the existing `FactoryOrder` shape.
- The app will replace rows in Supabase `factory_orders`.
- CSV import remains the fallback path when SharePoint sync is not available.

## Required Excel Table Columns

- مسلسل
- تاريخ الطلبية
- كود العميل
- الصنف
- الكمية المطلوبة
- المنفذ حتى تاريخه
- المتبقي
- المتاح على الأرض

## Planned Flow

1. User keeps the current production list in a shared SharePoint Excel file.
2. The workbook contains a named Excel Table with the required Arabic columns.
3. The app reads table rows through Microsoft Graph.
4. The app maps rows into `FactoryOrder`.
5. The app replaces `factory_orders` in Supabase.
6. The planner runs as it does today: Supabase factory orders -> AI plan -> deterministic validation -> WhatsApp/save.
7. CSV upload remains available as a fallback.

## Future Configuration

```env
MICROSOFT_TENANT_ID=
MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
SHAREPOINT_SITE_ID=
SHAREPOINT_DRIVE_ID=
SHAREPOINT_ITEM_ID=
SHAREPOINT_TABLE_NAME=
```

## Not Implemented Yet

- Microsoft login/auth flow.
- Microsoft Graph access token retrieval.
- Excel table row fetch.
- Supabase replacement triggered by SharePoint sync.
