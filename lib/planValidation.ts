import type {
  AiPlanDay,
  AiPlanValidationResult,
  FactoryOrder,
  MachineSettings,
} from "@/types/production";

const QUANTITY_TOLERANCE = 0.0001;

export type PlanValidationResult = AiPlanValidationResult;

export function validateSequenceHasSameOpenOrders(
  openOrders: FactoryOrder[],
  suggestedRowNumberSequence: number[],
): PlanValidationResult {
  return mergeValidationResults([
    validateNoDuplicateRows(openOrders, suggestedRowNumberSequence),
    validateNoMissingRows(openOrders, suggestedRowNumberSequence),
    validateNoExtraRows(openOrders, suggestedRowNumberSequence),
  ]);
}

export function validateNoDuplicateRows(
  _openOrders: FactoryOrder[],
  suggestedRowNumberSequence: number[],
): PlanValidationResult {
  const seenRows = new Set<number>();
  const duplicateRows = new Set<number>();

  for (const rowNumber of suggestedRowNumberSequence) {
    if (seenRows.has(rowNumber)) {
      duplicateRows.add(rowNumber);
    }

    seenRows.add(rowNumber);
  }

  return buildResult(
    Array.from(duplicateRows).map(
      (rowNumber) => `Duplicate row in suggested sequence: ${rowNumber}`,
    ),
  );
}

export function validateNoMissingRows(
  openOrders: FactoryOrder[],
  suggestedRowNumberSequence: number[],
): PlanValidationResult {
  const suggestedRows = new Set(suggestedRowNumberSequence);
  const missingRows = getOpenOrders(openOrders).filter(
    (order) => !suggestedRows.has(order.rowNumber),
  );

  return buildResult(
    missingRows.map(
      (order) => `Missing open order from suggested sequence: ${order.rowNumber}`,
    ),
  );
}

export function validateNoExtraRows(
  openOrders: FactoryOrder[],
  suggestedRowNumberSequence: number[],
): PlanValidationResult {
  const openRows = new Set(getOpenOrders(openOrders).map((order) => order.rowNumber));
  const extraRows = suggestedRowNumberSequence.filter(
    (rowNumber) => !openRows.has(rowNumber),
  );

  return buildResult(
    extraRows.map(
      (rowNumber) => `Extra or completed row in suggested sequence: ${rowNumber}`,
    ),
  );
}

export function validateDailyCapacity(
  openOrders: FactoryOrder[],
  suggestedRowNumberSequence: number[],
  averageCapacityTonsPerDay: number,
): PlanValidationResult {
  const orderByRow = new Map(getOpenOrders(openOrders).map((order) => [
    order.rowNumber,
    order,
  ]));
  const errors: string[] = [];
  let currentDayTons = 0;

  for (const rowNumber of suggestedRowNumberSequence) {
    const order = orderByRow.get(rowNumber);

    if (!order) {
      continue;
    }

    if (
      currentDayTons > 0 &&
      currentDayTons + order.quantityRemaining > averageCapacityTonsPerDay
    ) {
      currentDayTons = 0;
    }

    currentDayTons += order.quantityRemaining;

    if (order.quantityRemaining > averageCapacityTonsPerDay) {
      errors.push(
        `Row ${rowNumber} exceeds ${averageCapacityTonsPerDay} tons capacity.`,
      );
    }
  }

  return buildResult(errors);
}

export function validateAiPlanSuggestion(
  openOrders: FactoryOrder[],
  suggestedRowNumberSequence: number[],
  averageCapacityTonsPerDay: number,
  dayPlan?: AiPlanDay[],
): PlanValidationResult {
  const sequenceValidation = validateSequenceHasSameOpenOrders(
    openOrders,
    suggestedRowNumberSequence,
  );

  if (!dayPlan) {
    return sequenceValidation;
  }

  return mergeValidationResults([
    sequenceValidation,
    validateAiDayPlan(openOrders, dayPlan, averageCapacityTonsPerDay),
  ]);
}

export function buildDayPlanFromSequence(
  openOrders: FactoryOrder[],
  suggestedRowNumberSequence: number[],
  machineSettings: MachineSettings,
): AiPlanDay[] {
  // TODO: Enforce confirmed weekly rhythm once the planner has a real calendar start date.
  const orderByRow = new Map(
    getOpenOrders(openOrders).map((order) => [order.rowNumber, order]),
  );
  const dayPlan: AiPlanDay[] = [];
  let currentDay = createEmptyDay(1);

  for (const rowNumber of suggestedRowNumberSequence) {
    const order = orderByRow.get(rowNumber);

    if (!order) {
      continue;
    }

    let remainingTonsForOrder = order.quantityRemaining;
    let segmentIndex = 1;
    const isSplit = order.quantityRemaining > machineSettings.averageCapacityTonsPerDay;

    while (remainingTonsForOrder > QUANTITY_TOLERANCE) {
      const remainingDayCapacity =
        machineSettings.averageCapacityTonsPerDay - currentDay.totalTons;

      if (remainingDayCapacity <= QUANTITY_TOLERANCE) {
        dayPlan.push(currentDay);
        currentDay = createEmptyDay(currentDay.day + 1);
        continue;
      }

      const tons = Math.min(remainingTonsForOrder, remainingDayCapacity);
      const remainingAfterSegment = Math.max(remainingTonsForOrder - tons, 0);

      currentDay.orders.push({
        rowNumber: order.rowNumber,
        customerCode: order.customerCode,
        itemName: order.itemName,
        tons,
        tonsScheduled: tons,
        isSplit,
        segmentIndex,
        remainingAfterSegment,
        reason:
          remainingAfterSegment > QUANTITY_TOLERANCE
            ? "Split by 100 tons/day capacity"
            : "Scheduled from AI recommended sequence",
      });
      currentDay.totalTons += tons;
      remainingTonsForOrder = remainingAfterSegment;
      segmentIndex += 1;
    }
  }

  if (currentDay.orders.length > 0) {
    dayPlan.push(currentDay);
  }

  return dayPlan;
}

function validateAiDayPlan(
  openOrders: FactoryOrder[],
  dayPlan: AiPlanDay[],
  averageCapacityTonsPerDay: number,
): PlanValidationResult {
  const orderByRow = new Map(getOpenOrders(openOrders).map((order) => [
    order.rowNumber,
    order,
  ]));
  const plannedTonsByRow = new Map<number, number>();
  const errors: string[] = [];

  for (const day of dayPlan) {
    const orderTonsTotal = day.orders.reduce((total, order) => total + order.tons, 0);

    if (Math.abs(orderTonsTotal - day.totalTons) > QUANTITY_TOLERANCE) {
      errors.push(`Day ${day.day} total tons does not match its order tons.`);
    }

    if (day.totalTons > averageCapacityTonsPerDay) {
      errors.push(
        `Day ${day.day} exceeds ${averageCapacityTonsPerDay} tons capacity.`,
      );
    }

    for (const dayOrder of day.orders) {
      const sourceOrder = orderByRow.get(dayOrder.rowNumber);

      if (!sourceOrder) {
        errors.push(
          `Day ${day.day} includes row ${dayOrder.rowNumber}, which is not an open order.`,
        );
        continue;
      }

      if (dayOrder.tons <= 0 || Number.isNaN(dayOrder.tons)) {
        errors.push(
          `Day ${day.day} row ${dayOrder.rowNumber} has invalid planned tons.`,
        );
      }

      plannedTonsByRow.set(
        dayOrder.rowNumber,
        (plannedTonsByRow.get(dayOrder.rowNumber) ?? 0) + dayOrder.tons,
      );
    }
  }

  for (const order of getOpenOrders(openOrders)) {
    const plannedTons = plannedTonsByRow.get(order.rowNumber);

    if (plannedTons === undefined) {
      errors.push(`Row ${order.rowNumber} is missing from day plan.`);
      continue;
    }

    if (Math.abs(plannedTons - order.quantityRemaining) > QUANTITY_TOLERANCE) {
      errors.push(
        `Row ${order.rowNumber} total planned tons must equal remaining tons ${order.quantityRemaining}.`,
      );
    }
  }

  return buildResult(errors);
}

function getOpenOrders(orders: FactoryOrder[]) {
  return orders.filter((order) => order.quantityRemaining > 0);
}

function createEmptyDay(day: number): AiPlanDay {
  return {
    day,
    totalTons: 0,
    orders: [],
  };
}

function mergeValidationResults(
  results: PlanValidationResult[],
): PlanValidationResult {
  const errors = results.flatMap((result) => result.errors);
  return buildResult(errors);
}

function buildResult(errors: string[]): PlanValidationResult {
  return {
    valid: errors.length === 0,
    errors,
  };
}
