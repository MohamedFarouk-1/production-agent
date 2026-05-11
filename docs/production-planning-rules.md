# Production Planning Rules

- الكمية المطلوبة = tons required per order.
- المنفذ حتى تاريخه = tons completed so far.
- المتبقي = tons still needing production.
- المتاح على الأرض = completed/available finished output from the PO list.
- All quantities are already in tons.
- Do not apply any unit conversion.
- Do not divide quantities by 1000.
- If a file says 6,000, treat it as 6,000 tons.
- المتاح على الأرض is not raw material availability.
- المتاح على الأرض is not a stock coverage constraint.
- Main machine width = 3.5 meters.
- Average capacity = 100 tons/day.
- Use one average speed/capacity for now.
- Product-specific speeds will be added later.
- Normal orders are planned oldest open order first.
- Same الصنف can be grouped together if order dates are within 3 days.
- Conflict ranking:
  1. Oldest order.
  2. Urgent/important customer if marked manually.
  3. Larger المتبقي.
  4. Same الصنف grouping.
- Setup/changeover is caused by different الصنف, different GSM / gram weight, or different reel/roll width.
- Changeover duration pending confirmation from Tarek.
- Do not add a changeover time penalty yet.
- Weekly production rhythm:
  - Sunday is off.
  - Monday starts with 12 tons of Fluting 110 عادي.
  - After that, switch to Fluting مميز, any gramages.
  - Continue عادي if there are remaining عادي orders.
  - Thursday to Saturday should focus on Testliner.
- Large orders can be split across multiple days.
- For now, split large orders by 100 tons/day capacity.
- Do not warn when availableOnGround < quantityRemaining.
- Warnings are only data/completion consistency issues.
- AI may make judgment calls about grouping, tonnage, simplicity, and operational practicality.
- AI must not invent missing width, GSM, reel width, or manual urgency fields.
- AI must not invent, remove, or alter orders.
