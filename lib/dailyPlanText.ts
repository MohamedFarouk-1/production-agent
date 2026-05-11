import type {
  AiPlanSuggestion,
  FactoryOrder,
  FactoryScheduleResult,
} from "@/types/production";

export function buildArabicDailyPlanText(
  plan: FactoryScheduleResult,
  aiPlan?: AiPlanSuggestion | null,
  orders: FactoryOrder[] = [],
) {
  if (aiPlan) {
    return buildArabicAiDailyPlanText(aiPlan, orders, plan);
  }

  const lines = ["خطة الإنتاج اليومية", ""];

  for (const day of plan.dailyPlans) {
    const dayOrders = plan.scheduled.filter(
      (order) => order.plannedDay === day.plannedDay,
    );

    lines.push(`${day.plannedDayLabel} - إجمالي ${formatNumber(day.totalTons)} طن`);

    for (const order of dayOrders) {
      lines.push(
        `${order.sequence}. صف ${order.rowNumber} - ${order.itemName} - العميل ${order.customerCode} - المخطط ${formatNumber(order.tonsScheduled)} طن`,
      );
    }

    lines.push("");
  }

  if (plan.warnings.length > 0) {
    lines.push("تنبيهات البيانات:");

    for (const warning of plan.warnings) {
      lines.push(
        `- صف ${warning.rowNumber}: ${warning.itemName} - ${warning.message}`,
      );
    }
  } else {
    lines.push("لا توجد تنبيهات بيانات.");
  }

  return lines.join("\n").trim();
}

function buildArabicAiDailyPlanText(
  aiPlan: AiPlanSuggestion,
  orders: FactoryOrder[],
  plan: FactoryScheduleResult,
) {
  const orderByRow = new Map(orders.map((order) => [order.rowNumber, order]));
  const lines = ["خطة الإنتاج اليومية", ""];

  for (const day of aiPlan.dayPlan) {
    lines.push(`اليوم ${day.day} - إجمالي ${formatNumber(day.totalTons)} طن`);

    day.orders.forEach((dayOrder, index) => {
      const sourceOrder = orderByRow.get(dayOrder.rowNumber);

      lines.push(
        `${index + 1}. صف ${dayOrder.rowNumber} - ${sourceOrder?.itemName ?? "-"} - العميل ${sourceOrder?.customerCode ?? "-"} - المخطط ${formatNumber(dayOrder.tonsScheduled)} طن`,
      );
    });

    lines.push("");
  }

  if (plan.warnings.length > 0) {
    lines.push("تنبيهات البيانات:");

    for (const warning of plan.warnings) {
      lines.push(
        `- صف ${warning.rowNumber}: ${warning.itemName} - ${warning.message}`,
      );
    }
  } else {
    lines.push("لا توجد تنبيهات بيانات.");
  }

  return lines.join("\n").trim();
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en").format(value);
}
