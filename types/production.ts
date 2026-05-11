export type FactoryOrder = {
  id?: string;
  rowNumber: number;
  orderDate: string;
  customerCode: string;
  itemName: string;
  quantityRequired: number;
  quantityProduced: number;
  quantityRemaining: number;
  availableOnGround?: number | null;
};

export type FactoryScheduledOrder = FactoryOrder & {
  sequence: number;
  plannedDay: number;
  plannedDayLabel: string;
  originalRowNumber: number;
  tonsScheduled: number;
  remainingTonsAfterSegment: number;
  splitSegment: number;
  splitSegmentCount: number;
  cumulativeTonsForDay: number;
  remainingDayCapacity: number;
  reasons: string[];
};

export type FactoryWarning = {
  type:
    | "quantity_mismatch"
    | "invalid_quantity"
    | "available_exceeds_required";
  rowNumber: number;
  orderDate: string;
  customerCode: string;
  itemName: string;
  message: string;
};

export type FactoryScheduleSummary = {
  totalOrders: number;
  openOrders: number;
  completedOrders: number;
  totalRequired: number;
  totalProduced: number;
  totalRemaining: number;
  totalAvailableOnGround: number;
  totalScheduledTons: number;
  estimatedProductionDays: number;
  warningCount: number;
  optionalAvailableOnGroundMissingCount: number;
};

export type MachineSettings = {
  maxWidthMeters: 3.5;
  averageCapacityTonsPerDay: 100;
  useAverageSpeed: true;
};

export type FactoryDailyPlan = {
  plannedDay: number;
  plannedDayLabel: string;
  totalTons: number;
  remainingCapacity: number;
};

export type FactoryScheduleResult = {
  machineSettings: MachineSettings;
  scheduled: FactoryScheduledOrder[];
  dailyPlans: FactoryDailyPlan[];
  warnings: FactoryWarning[];
  summary: FactoryScheduleSummary;
};

export type AiPlanRecommendation = "use_ai_plan" | "needs_manager_review";

export type AiPlanDayOrder = {
  rowNumber: number;
  customerCode?: string;
  itemName?: string;
  tons: number;
  tonsScheduled: number;
  isSplit: boolean;
  segmentIndex: number;
  remainingAfterSegment: number;
  reason: string;
};

export type AiPlanDay = {
  day: number;
  totalTons: number;
  orders: AiPlanDayOrder[];
};

export type AiPlanSuggestion = {
  recommendation: AiPlanRecommendation;
  rationale: string;
  suggestedSequence: number[];
  dayPlan: AiPlanDay[];
  tradeoffs: string[];
  managerQuestions: string[];
};

export type AiPlanValidationResult = {
  valid: boolean;
  errors: string[];
};
