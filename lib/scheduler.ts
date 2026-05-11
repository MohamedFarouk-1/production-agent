import type {
  FactoryDailyPlan,
  FactoryOrder,
  FactoryScheduleResult,
  FactoryScheduledOrder,
  FactoryWarning,
  MachineSettings,
} from "@/types/production";

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const QUANTITY_TOLERANCE = 0.0001;

export const machineSettings: MachineSettings = {
  maxWidthMeters: 3.5,
  averageCapacityTonsPerDay: 100,
  useAverageSpeed: true,
};

export const mockFactoryOrders: FactoryOrder[] = [
  {
    rowNumber: 1,
    orderDate: "2026-05-01",
    customerCode: "C-104",
    itemName: "كرتون بيتزا كبير",
    quantityRequired: 12,
    quantityProduced: 6,
    quantityRemaining: 6,
    availableOnGround: 2.5,
  },
  {
    rowNumber: 2,
    orderDate: "2026-05-01",
    customerCode: "C-221",
    itemName: "علبة شحن صغيرة",
    quantityRequired: 8,
    quantityProduced: 8,
    quantityRemaining: 0,
    availableOnGround: 1.2,
  },
  {
    rowNumber: 3,
    orderDate: "2026-05-02",
    customerCode: "C-104",
    itemName: "كرتون بيتزا كبير",
    quantityRequired: 9,
    quantityProduced: 3,
    quantityRemaining: 6,
    availableOnGround: 7,
  },
  {
    rowNumber: 4,
    orderDate: "2026-05-03",
    customerCode: "C-318",
    itemName: "علبة تمر فاخر",
    quantityRequired: 15,
    quantityProduced: 5,
    quantityRemaining: 10,
    availableOnGround: null,
  },
  {
    rowNumber: 5,
    orderDate: "2026-05-03",
    customerCode: "C-155",
    itemName: "كرتون مياه",
    quantityRequired: 20,
    quantityProduced: 12.5,
    quantityRemaining: 7.5,
    availableOnGround: 9,
  },
  {
    rowNumber: 6,
    orderDate: "2026-05-04",
    customerCode: "C-221",
    itemName: "علبة شحن صغيرة",
    quantityRequired: 11,
    quantityProduced: 1,
    quantityRemaining: 10,
    availableOnGround: 4,
  },
  {
    rowNumber: 7,
    orderDate: "2026-05-04",
    customerCode: "C-409",
    itemName: "كرتون مياه",
    quantityRequired: 7,
    quantityProduced: 0,
    quantityRemaining: 7,
    availableOnGround: 7.5,
  },
  {
    rowNumber: 8,
    orderDate: "2026-05-05",
    customerCode: "C-318",
    itemName: "علبة تمر فاخر",
    quantityRequired: 6,
    quantityProduced: 6,
    quantityRemaining: 0,
    availableOnGround: 0,
  },
];

export function generateFactorySchedule(
  orders: FactoryOrder[],
  options: {
    allowSplitting?: boolean;
    planningStartDate?: string;
  } = {},
): FactoryScheduleResult {
  const openOrders = groupNearbyItems(
    orders.filter((order) => order.quantityRemaining > 0),
  );
  const scheduled = planDailyCapacity(openOrders, {
    allowSplitting: options.allowSplitting ?? true,
    planningStartDate: options.planningStartDate,
  });
  const dailyPlans = createDailyPlans(scheduled, options.planningStartDate);
  const warnings = createWarnings(orders);

  return {
    machineSettings,
    scheduled,
    dailyPlans,
    warnings,
    summary: {
      totalOrders: orders.length,
      openOrders: openOrders.length,
      completedOrders: orders.length - openOrders.length,
      totalRequired: sumOrders(orders, "quantityRequired"),
      totalProduced: sumOrders(orders, "quantityProduced"),
      totalRemaining: sumOrders(orders, "quantityRemaining"),
      totalAvailableOnGround: orders.reduce(
        (total, order) =>
          total +
          (isMissingAvailableOnGround(order.availableOnGround)
            ? 0
            : order.availableOnGround),
        0,
      ),
      totalScheduledTons: scheduled.reduce(
        (total, order) => total + order.tonsScheduled,
        0,
      ),
      estimatedProductionDays: dailyPlans.length,
      warningCount: warnings.length,
      optionalAvailableOnGroundMissingCount: orders.filter((order) =>
        isMissingAvailableOnGround(order.availableOnGround),
      ).length,
    },
  };
}

function groupNearbyItems(orders: FactoryOrder[]) {
  const sortedOrders = orders.toSorted((first, second) => {
    const dateDifference = daysBetween(first.orderDate, second.orderDate);

    if (dateDifference !== 0) {
      return dateDifference;
    }

    const quantityDifference =
      second.quantityRemaining - first.quantityRemaining;

    if (quantityDifference !== 0) {
      return quantityDifference;
    }

    return first.itemName.localeCompare(second.itemName);
  });

  const groupedOrders: FactoryOrder[] = [];
  const usedRows = new Set<number>();

  for (const order of sortedOrders) {
    if (usedRows.has(order.rowNumber)) {
      continue;
    }

    groupedOrders.push(order);
    usedRows.add(order.rowNumber);

    for (const nearbyOrder of sortedOrders) {
      const datesAreClose =
        Math.abs(daysBetween(order.orderDate, nearbyOrder.orderDate)) <= 3;

      if (
        !usedRows.has(nearbyOrder.rowNumber) &&
        nearbyOrder.itemName === order.itemName &&
        datesAreClose
      ) {
        groupedOrders.push(nearbyOrder);
        usedRows.add(nearbyOrder.rowNumber);
      }
    }
  }

  return groupedOrders;
}

function planDailyCapacity(
  orders: FactoryOrder[],
  options: {
    allowSplitting: boolean;
    planningStartDate?: string;
  },
) {
  const scheduled: FactoryScheduledOrder[] = [];
  let plannedDay = 1;
  let cumulativeTonsForDay = 0;
  let sequence = 1;

  orders.forEach((order) => {
    const baseReasons = [
      "Open order with remaining tons",
      "Oldest open order priority",
    ];
    const groupedWithSameItem = orders.some(
      (otherOrder) =>
        otherOrder.rowNumber !== order.rowNumber &&
        otherOrder.itemName === order.itemName &&
        Math.abs(daysBetween(order.orderDate, otherOrder.orderDate)) <= 3,
    );

    if (groupedWithSameItem) {
      baseReasons.push("Grouped with same الصنف within 3 days");
    }

    if (!options.allowSplitting) {
      const result = scheduleSegment({
        order,
        tonsScheduled: order.quantityRemaining,
        remainingTonsAfterSegment: 0,
        splitSegment: 1,
        splitSegmentCount: 1,
        plannedDay,
        cumulativeTonsForDay,
        sequence,
        reasons: baseReasons,
      });

      plannedDay = result.plannedDay;
      cumulativeTonsForDay = result.cumulativeTonsForDay;
      sequence += 1;
      scheduled.push(result.scheduledOrder);
      return;
    }

    let remainingTonsForOrder = order.quantityRemaining;
    let splitSegment = 1;
    const firstOrderSegmentIndex = scheduled.length;

    while (remainingTonsForOrder > QUANTITY_TOLERANCE) {
      if (cumulativeTonsForDay >= machineSettings.averageCapacityTonsPerDay) {
        plannedDay += 1;
        cumulativeTonsForDay = 0;
      }

      const availableCapacity =
        machineSettings.averageCapacityTonsPerDay - cumulativeTonsForDay;
      const tonsScheduled = Math.min(remainingTonsForOrder, availableCapacity);
      const remainingTonsAfterSegment = Math.max(
        remainingTonsForOrder - tonsScheduled,
        0,
      );
      const reasons = [...baseReasons];

      if (cumulativeTonsForDay > 0 && splitSegment > 1) {
        reasons.push("Continued on same day until daily capacity was full");
      }

      cumulativeTonsForDay += tonsScheduled;
      reasons.push(`Fits within ${getPlannedDayLabel(plannedDay, options.planningStartDate)} capacity`);

      scheduled.push({
        ...order,
        sequence,
        plannedDay,
        plannedDayLabel: getPlannedDayLabel(plannedDay, options.planningStartDate),
        originalRowNumber: order.rowNumber,
        tonsScheduled,
        remainingTonsAfterSegment,
        splitSegment,
        splitSegmentCount: 1,
        cumulativeTonsForDay,
        remainingDayCapacity: Math.max(
          machineSettings.averageCapacityTonsPerDay - cumulativeTonsForDay,
          0,
        ),
        reasons,
      });

      remainingTonsForOrder = remainingTonsAfterSegment;
      splitSegment += 1;
      sequence += 1;
    }

    const splitSegmentCount = scheduled.length - firstOrderSegmentIndex;

    if (splitSegmentCount > 1) {
      for (let index = firstOrderSegmentIndex; index < scheduled.length; index += 1) {
        scheduled[index].splitSegmentCount = splitSegmentCount;
        scheduled[index].reasons.push("Order split by 100 tons/day capacity");
      }
    }
  });

  return scheduled;
}

function scheduleSegment(input: {
  order: FactoryOrder;
  tonsScheduled: number;
  remainingTonsAfterSegment: number;
  splitSegment: number;
  splitSegmentCount: number;
  plannedDay: number;
  cumulativeTonsForDay: number;
  sequence: number;
  reasons: string[];
}) {
  let plannedDay = input.plannedDay;
  let cumulativeTonsForDay = input.cumulativeTonsForDay;
  const reasons = [...input.reasons];

  if (
    cumulativeTonsForDay > 0 &&
    cumulativeTonsForDay + input.tonsScheduled >
      machineSettings.averageCapacityTonsPerDay
  ) {
    plannedDay += 1;
    cumulativeTonsForDay = 0;
    reasons.push("Moved to next day because daily capacity was full");
  }

  cumulativeTonsForDay += input.tonsScheduled;

  if (input.tonsScheduled <= machineSettings.averageCapacityTonsPerDay) {
    reasons.push(`Fits within Day ${plannedDay} capacity`);
  } else {
    reasons.push("Exceeds average daily capacity; order kept whole because splitting is disabled");
  }

  return {
    plannedDay,
    cumulativeTonsForDay,
    scheduledOrder: {
      ...input.order,
      sequence: input.sequence,
      plannedDay,
      plannedDayLabel: `Day ${plannedDay}`,
      originalRowNumber: input.order.rowNumber,
      tonsScheduled: input.tonsScheduled,
      remainingTonsAfterSegment: input.remainingTonsAfterSegment,
      splitSegment: input.splitSegment,
      splitSegmentCount: input.splitSegmentCount,
      cumulativeTonsForDay,
      remainingDayCapacity: Math.max(
        machineSettings.averageCapacityTonsPerDay - cumulativeTonsForDay,
        0,
      ),
      reasons,
    },
  };
}

function createDailyPlans(
  scheduled: FactoryScheduledOrder[],
  planningStartDate?: string,
): FactoryDailyPlan[] {
  const totalsByDay = new Map<number, number>();

  for (const order of scheduled) {
    totalsByDay.set(
      order.plannedDay,
      (totalsByDay.get(order.plannedDay) ?? 0) + order.tonsScheduled,
    );
  }

  return Array.from(totalsByDay.entries()).map(([plannedDay, totalTons]) => ({
    plannedDay,
    plannedDayLabel: getPlannedDayLabel(plannedDay, planningStartDate),
    totalTons,
    remainingCapacity: Math.max(
      machineSettings.averageCapacityTonsPerDay - totalTons,
      0,
    ),
  }));
}

function createWarnings(orders: FactoryOrder[]) {
  const warnings: FactoryWarning[] = [];

  for (const order of orders) {
    if (hasInvalidQuantity(order)) {
      warnings.push({
        type: "invalid_quantity",
        rowNumber: order.rowNumber,
        orderDate: order.orderDate,
        customerCode: order.customerCode,
        itemName: order.itemName,
        message: "يوجد رقم غير صحيح أو سالب.",
      });
    }

    if (
      Math.abs(
        order.quantityProduced + order.quantityRemaining - order.quantityRequired,
      ) > QUANTITY_TOLERANCE
    ) {
      warnings.push({
        type: "quantity_mismatch",
        rowNumber: order.rowNumber,
        orderDate: order.orderDate,
        customerCode: order.customerCode,
        itemName: order.itemName,
        message: "المنفذ + المتبقي لا يساوي الكمية المطلوبة.",
      });
    }

    if (
      !isMissingAvailableOnGround(order.availableOnGround) &&
      order.availableOnGround > order.quantityRequired
    ) {
      warnings.push({
        type: "available_exceeds_required",
        rowNumber: order.rowNumber,
        orderDate: order.orderDate,
        customerCode: order.customerCode,
        itemName: order.itemName,
        message: "المتاح على الأرض أكبر من الكمية المطلوبة.",
      });
    }
  }

  return warnings;
}

function hasInvalidQuantity(order: FactoryOrder) {
  const quantities = [
    order.quantityRequired,
    order.quantityProduced,
    order.quantityRemaining,
    order.availableOnGround,
  ];

  return quantities.some(
    (quantity) =>
      quantity !== null &&
      quantity !== undefined &&
      (Number.isNaN(quantity) || quantity < 0),
  );
}

function isMissingAvailableOnGround(
  availableOnGround: FactoryOrder["availableOnGround"],
): availableOnGround is null | undefined {
  return (
    availableOnGround === null ||
    availableOnGround === undefined ||
    Number.isNaN(availableOnGround)
  );
}

function sumOrders(
  orders: FactoryOrder[],
  key: "quantityRequired" | "quantityProduced" | "quantityRemaining",
) {
  return orders.reduce((total, order) => total + order[key], 0);
}

function getPlannedDayLabel(plannedDay: number, planningStartDate?: string) {
  // TODO: Add manager-controlled calendar scheduling when a planning start date exists in the UI/data.
  if (!planningStartDate) {
    return `Day ${plannedDay}`;
  }

  return formatDateLabel(getProductionDate(plannedDay, planningStartDate));
}

function getProductionDate(plannedDay: number, planningStartDate: string) {
  const date = parseDateOnly(planningStartDate);
  let productionDays = 0;

  while (productionDays < plannedDay) {
    if (date.getUTCDay() !== 0) {
      productionDays += 1;
    }

    if (productionDays < plannedDay) {
      date.setUTCDate(date.getUTCDate() + 1);
    }
  }

  return date;
}

function parseDateOnly(dateString: string) {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function formatDateLabel(date: Date) {
  return date.toISOString().slice(0, 10);
}

function daysBetween(firstDate: string, secondDate: string) {
  return (dateOnlyValue(firstDate) - dateOnlyValue(secondDate)) / DAY_IN_MS;
}

function dateOnlyValue(dateString: string) {
  const [year, month, day] = dateString.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}
