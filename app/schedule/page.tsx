"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  generateFactorySchedule,
  mockFactoryOrders,
} from "@/lib/scheduler";
import {
  type CsvImportDiagnostics,
  mapOrderToInsertRow,
  parseProductionCsv,
  productionCsvColumns,
} from "@/lib/csvImport";
import { buildArabicDailyPlanText } from "@/lib/dailyPlanText";
import { getSupabaseClient } from "@/lib/supabaseClient";
import type {
  AiPlanSuggestion,
  AiPlanValidationResult,
  FactoryOrder,
  FactoryScheduledOrder,
  FactoryWarning,
} from "@/types/production";

type DataSource = "mock" | "supabase";

type GenerateAiPlanResponse = {
  aiPlan: AiPlanSuggestion | null;
  validation: AiPlanValidationResult;
  message?: string;
};

type SupabaseFactoryOrderRow = {
  id: string;
  row_number: number;
  order_date: string;
  customer_code: string;
  item_name: string;
  quantity_required: number | string;
  quantity_produced: number | string;
  quantity_remaining: number | string;
  available_on_ground?: number | string | null;
};

const nilUuid = "00000000-0000-0000-0000-000000000000";
const arabicColumns = productionCsvColumns;

const monthLabels = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export default function SchedulePage() {
  const [hasGeneratedPlan, setHasGeneratedPlan] = useState(false);
  const [orders, setOrders] = useState<FactoryOrder[]>(mockFactoryOrders);
  const [dataSource, setDataSource] = useState<DataSource>("mock");
  const [loadMessage, setLoadMessage] = useState("Using mock data");
  const [saveMessage, setSaveMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isExplaining, setIsExplaining] = useState(false);
  const [explanation, setExplanation] = useState("");
  const [explanationMessage, setExplanationMessage] = useState("");
  const [csvPreviewOrders, setCsvPreviewOrders] = useState<FactoryOrder[]>([]);
  const [csvMessage, setCsvMessage] = useState("");
  const [importStatusLines, setImportStatusLines] = useState<string[]>([]);
  const [csvDiagnostics, setCsvDiagnostics] =
    useState<CsvImportDiagnostics | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const [isGeneratingAiPlan, setIsGeneratingAiPlan] = useState(false);
  const [aiPlan, setAiPlan] = useState<AiPlanSuggestion | null>(null);
  const [aiValidation, setAiValidation] =
    useState<AiPlanValidationResult | null>(null);
  const [aiPlanMessage, setAiPlanMessage] = useState("");
  const plan = useMemo(() => generateFactorySchedule(orders), [orders]);
  const hasSupabaseConfig = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
  const hasValidatedAiPlan = Boolean(aiPlan && aiValidation?.valid);
  const hasPendingCsvImport = csvPreviewOrders.length > 0;
  const saveTargetLabel = hasValidatedAiPlan
    ? "Save will store the validated AI plan."
    : hasGeneratedPlan
      ? "Save will store the baseline plan."
      : "Generate a plan before saving.";

  const reloadOrdersFromSupabase = useCallback(async (fallbackToMock = true) => {
    const supabase = getSupabaseClient();

    if (!supabase) {
      if (fallbackToMock) {
        setOrders(mockFactoryOrders);
        setDataSource("mock");
        setLoadMessage("Using mock data");
      }
      return {
        ok: false,
        rowCount: 0,
        errorMessage: "Supabase is not configured.",
      };
    }

    const { data, error } = await supabase
      .from("factory_orders")
      .select("*")
      .order("row_number", { ascending: true });
    const rawDataLength = data?.length ?? 0;

    if (error || !data || rawDataLength === 0) {
      if (fallbackToMock) {
        setOrders(mockFactoryOrders);
        setDataSource("mock");
        setLoadMessage("Using mock data");
      }
      return {
        ok: false,
        rowCount: rawDataLength,
        errorMessage: error?.message ?? "No rows returned from Supabase.",
      };
    }

    const mappedOrders = data.map((row) => mapFactoryOrderRow(row));
    setOrders(mappedOrders);
    setDataSource("supabase");
    setLoadMessage("Using Supabase data");
    return {
      ok: true,
      rowCount: mappedOrders.length,
      firstOrder: mappedOrders[0],
    };
  }, []);

  useEffect(() => {
    let isActive = true;

    async function loadOrders() {
      if (isActive) {
        await reloadOrdersFromSupabase();
      }
    }

    loadOrders();

    return () => {
      isActive = false;
    };
  }, [reloadOrdersFromSupabase]);

  async function handleSaveSchedule() {
    const canSaveAiPlan = Boolean(aiPlan && aiValidation?.valid);

    if (!hasGeneratedPlan && !canSaveAiPlan) {
      return;
    }

    if (dataSource !== "supabase") {
      setSaveMessage("Saving requires Supabase.");
      return;
    }

    const supabase = getSupabaseClient();

    if (!supabase) {
      setSaveMessage("Saving requires Supabase.");
      return;
    }

    setIsSaving(true);
    setSaveMessage("");

    const { data: scheduleRow, error: scheduleError } = await supabase
      .from("production_schedules")
      .insert({
        title: canSaveAiPlan
          ? "AI recommended production backlog plan"
          : "Production backlog plan",
        notes: canSaveAiPlan
          ? `Validated AI plan generated from ${aiPlan?.suggestedSequence.length ?? 0} open orders.`
          : `Generated from ${plan.scheduled.length} open orders.`,
      })
      .select("id")
      .single();

    if (scheduleError || !scheduleRow?.id) {
      setIsSaving(false);
      setSaveMessage("Could not save schedule.");
      return;
    }

    const warningsByRow = new Map(
      plan.warnings.map((warning) => [
        warning.rowNumber,
        {
          type: warning.type,
          message: plan.warnings
            .filter((rowWarning) => rowWarning.rowNumber === warning.rowNumber)
            .map((rowWarning) => rowWarning.message)
            .join(" | "),
        },
      ]),
    );
    const scheduleItems = buildScheduleItemsToSave({
      scheduleId: scheduleRow.id,
      orders,
      baselineOrders: plan.scheduled,
      aiPlan: canSaveAiPlan ? aiPlan : null,
      warningsByRow,
    });

    const { error: itemsError } = await supabase
      .from("production_schedule_items")
      .insert(scheduleItems);

    setIsSaving(false);
    setSaveMessage(
      itemsError ? "Could not save schedule items." : "Schedule saved.",
    );
  }

  async function handleExplainPlan() {
    if (!hasGeneratedPlan) {
      return;
    }

    setIsExplaining(true);
    setExplanation("");
    setExplanationMessage("");

    const response = await fetch("/api/explain-schedule", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        schedule: plan,
        summary: plan.summary,
        warnings: plan.warnings,
        scheduledOpenOrders: plan.scheduled,
      }),
    });
    const result = (await response.json()) as {
      explanation?: string;
      error?: string;
    };

    setIsExplaining(false);

    if (!response.ok || !result.explanation) {
      setExplanationMessage(result.error ?? "Could not explain the plan.");
      return;
    }

    setExplanation(result.explanation);
  }

  async function handleGenerateAiPlan() {
    if (isImporting || hasPendingCsvImport) {
      setAiPlanMessage("Import the selected CSV before generating a new plan.");
      return;
    }

    setIsGeneratingAiPlan(true);
    setAiPlan(null);
    setAiValidation(null);
    setAiPlanMessage("");
    setSaveMessage("");
    setExplanationMessage("");

    const response = await fetch("/api/generate-ai-plan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        orders,
        machineSettings: plan.machineSettings,
        warnings: plan.warnings,
        baselinePlan: plan,
      }),
    });
    const result = (await response.json()) as GenerateAiPlanResponse;

    setIsGeneratingAiPlan(false);
    setHasGeneratedPlan(true);
    setAiPlan(result.aiPlan);
    setAiValidation(result.validation);
    setAiPlanMessage(
      result.validation.valid
        ? "AI plan passed validation."
        : result.message ?? "AI plan rejected by validation",
    );
  }

  async function handleCsvFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    setCsvPreviewOrders([]);
    setCsvMessage("");
    setImportStatusLines([]);
    setCsvDiagnostics(null);
    clearGeneratedOutput();

    if (!file) {
      return;
    }

    const csvText = await file.text();
    const parsed = parseProductionCsv(csvText);
    setCsvDiagnostics(parsed.diagnostics);

    if (!parsed.ok) {
      setCsvMessage(parsed.message);
      return;
    }

    const firstParsedOrder = parsed.orders[0];

    setCsvPreviewOrders(parsed.orders);
    setImportStatusLines([
      `Parsed ${parsed.orders.length} rows`,
      `First parsed customer code: ${firstParsedOrder?.customerCode ?? "-"}`,
      `First parsed item name: ${firstParsedOrder?.itemName ?? "-"}`,
      `First parsed required quantity: ${firstParsedOrder?.quantityRequired ?? "-"}`,
      `First parsed produced: ${firstParsedOrder?.quantityProduced ?? "-"}`,
      `First parsed remaining: ${firstParsedOrder?.quantityRemaining ?? "-"}`,
      `First parsed available on ground: ${
        firstParsedOrder?.availableOnGround ?? "null"
      }`,
    ]);
    setCsvMessage(`${parsed.orders.length} rows ready to import.`);
  }

  async function handleImportCsv() {
    if (csvPreviewOrders.length === 0) {
      setCsvMessage("No parsed CSV rows are ready to import.");
      return;
    }

    const supabase = getSupabaseClient();

    if (!supabase) {
      setCsvMessage("Import requires Supabase.");
      return;
    }

    const firstParsedOrder = csvPreviewOrders[0];
    const rowsToImport = csvPreviewOrders.map(mapOrderToInsertRow);

    setIsImporting(true);
    setCsvMessage("");
    setImportStatusLines([
      `Parsed ${rowsToImport.length} rows`,
      `First parsed customer code: ${firstParsedOrder?.customerCode ?? "-"}`,
      `First parsed item name: ${firstParsedOrder?.itemName ?? "-"}`,
      `First parsed required quantity: ${firstParsedOrder?.quantityRequired ?? "-"}`,
      `First parsed produced: ${firstParsedOrder?.quantityProduced ?? "-"}`,
      `First parsed remaining: ${firstParsedOrder?.quantityRemaining ?? "-"}`,
      `First parsed available on ground: ${
        firstParsedOrder?.availableOnGround ?? "null"
      }`,
      "Delete started",
    ]);

    const { data: deletedRows, error: deleteError } = await supabase
      .from("factory_orders")
      .delete()
      .neq("id", nilUuid)
      .select("id");

    if (deleteError) {
      setIsImporting(false);
      setImportStatusLines((currentLines) => [
        ...currentLines,
        `Delete failed: ${deleteError.message}`,
      ]);
      setCsvMessage(`Import failed while clearing old rows: ${deleteError.message}`);
      return;
    }

    setImportStatusLines((currentLines) => [
      ...currentLines,
      `Delete completed: ${deletedRows?.length ?? 0} old rows deleted`,
    ]);

    const { count: remainingRows, error: countError } = await supabase
      .from("factory_orders")
      .select("id", { count: "exact", head: true });

    if (countError) {
      setIsImporting(false);
      setImportStatusLines((currentLines) => [
        ...currentLines,
        `Delete confirmation failed: ${countError.message}`,
      ]);
      setCsvMessage(
        `Import failed while checking cleared rows: ${countError.message}`,
      );
      return;
    }

    if ((remainingRows ?? 0) > 0) {
      setIsImporting(false);
      setImportStatusLines((currentLines) => [
        ...currentLines,
        `Delete confirmation failed: ${remainingRows} rows still remain`,
      ]);
      setCsvMessage(
        `Import failed while clearing old rows: ${remainingRows} rows still remain in Supabase.`,
      );
      return;
    }

    setImportStatusLines((currentLines) => [
      ...currentLines,
      "Confirmed delete completed",
      "Insert started",
    ]);

    const { data: insertedRows, error: insertError } = await supabase
      .from("factory_orders")
      .insert(rowsToImport)
      .select("row_number, customer_code, item_name");

    if (insertError) {
      setIsImporting(false);
      setImportStatusLines((currentLines) => [
        ...currentLines,
        `Insert failed: ${insertError.message}`,
      ]);
      setCsvMessage(`Import failed while adding rows: ${insertError.message}`);
      return;
    }

    const insertedCount = insertedRows?.length ?? 0;

    setImportStatusLines((currentLines) => [
      ...currentLines,
      `Inserted ${insertedCount} rows`,
    ]);

    if (insertedCount !== rowsToImport.length) {
      setIsImporting(false);
      setImportStatusLines((currentLines) => [
        ...currentLines,
        `Insert count mismatch: expected ${rowsToImport.length}, got ${insertedCount}`,
      ]);
      setCsvMessage(
        `Import failed: expected to insert ${rowsToImport.length} rows but Supabase returned ${insertedCount}.`,
      );
      return;
    }

    setImportStatusLines((currentLines) => [...currentLines, "Reload started"]);

    const reloadResult = await reloadOrdersFromSupabase(false);

    if (!reloadResult.ok) {
      setIsImporting(false);
      setImportStatusLines((currentLines) => [
        ...currentLines,
        `Reload failed: ${reloadResult.errorMessage}`,
      ]);
      setCsvMessage(
        `Import finished, but reload failed: ${reloadResult.errorMessage}`,
      );
      return;
    }

    const firstImportedOrder = reloadResult.firstOrder;

    setImportStatusLines((currentLines) => [
      ...currentLines,
      `Reloaded ${reloadResult.rowCount} rows from Supabase`,
      `First imported customer code: ${firstImportedOrder?.customerCode ?? "-"}`,
      `First imported item name: ${firstImportedOrder?.itemName ?? "-"}`,
    ]);
    clearGeneratedOutput();
    setCsvPreviewOrders([]);
    setCsvDiagnostics(null);
    setCsvMessage(
      "تم استيراد قائمة الأوامر بنجاح. اضغط Generate AI Plan لإنشاء خطة جديدة.",
    );
    setIsImporting(false);
  }

  async function handleCopyDailyPlan() {
    if (!hasGeneratedPlan) {
      return;
    }

    await navigator.clipboard.writeText(
      buildArabicDailyPlanText(
        plan,
        aiValidation?.valid ? aiPlan : null,
        orders,
      ),
    );
    setCopyMessage("Daily plan copied.");
  }

  function clearGeneratedOutput() {
    setHasGeneratedPlan(false);
    setExplanation("");
    setExplanationMessage("");
    setAiPlan(null);
    setAiValidation(null);
    setAiPlanMessage("");
    setSaveMessage("");
    setCopyMessage("");
  }

  return (
    <main className="min-h-screen bg-stone-50 px-5 py-8 text-zinc-950 sm:px-8 lg:px-12">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-8">
        <header className="flex flex-col gap-5 border-b border-zinc-200 pb-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm font-medium uppercase tracking-wide text-teal-700">
              Production planning MVP
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-normal text-zinc-950 sm:text-4xl">
              Production Backlog Plan
            </h1>
            <p className="mt-3 max-w-2xl text-base leading-7 text-zinc-600">
              A simple open-order sequence based only on the current production
              list: order date, item, quantities, and completed product available
              on the floor.
            </p>
          </div>
          <span className="w-fit rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700">
            {loadMessage}
          </span>
        </header>

        {saveMessage || explanationMessage || copyMessage || aiPlanMessage ? (
          <p className="rounded-md border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-700">
            {saveMessage || explanationMessage || copyMessage || aiPlanMessage}
          </p>
        ) : null}

        <section className="rounded-lg border border-zinc-200 bg-white">
          <SectionHeader
            title="Planning Assistant"
            description="Upload the order list, generate the AI plan, copy it for WhatsApp, then save the final schedule."
          />
          <div className="flex flex-col gap-4 px-5 py-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvFileChange}
                className="block w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-700 file:mr-4 file:rounded-md file:border-0 file:bg-zinc-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-zinc-700 sm:max-w-md"
              />
              <button
                type="button"
                onClick={handleImportCsv}
                disabled={csvPreviewOrders.length === 0 || isImporting}
                className="h-11 w-full rounded-md border border-zinc-300 bg-white px-5 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 sm:w-fit"
              >
                {isImporting ? "Importing..." : "1. Upload Order List"}
              </button>
            </div>
            {csvMessage ? (
              <p className="text-sm text-zinc-700">{csvMessage}</p>
            ) : null}
            <p className="text-sm text-zinc-600">
              All quantities must be entered in tons. Example: enter 6 for 6
              tons, not 6,000.
            </p>
            {importStatusLines.length > 0 || csvDiagnostics ? (
              <details className="rounded-md border border-zinc-200 bg-zinc-50">
                <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-zinc-800">
                  Import details
                </summary>
                <div className="flex flex-col gap-4 border-t border-zinc-200 p-4">
                  {importStatusLines.length > 0 ? (
                    <div className="text-sm text-zinc-700">
                      <p className="font-semibold text-zinc-950">Import status</p>
                      <ul className="mt-2 flex flex-col gap-1">
                        {importStatusLines.map((statusLine) => (
                          <li key={statusLine}>{statusLine}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {csvDiagnostics ? (
                    <CsvDiagnosticsPanel diagnostics={csvDiagnostics} />
                  ) : null}
                </div>
              </details>
            ) : null}
            {!hasSupabaseConfig ? (
              <p className="text-sm text-amber-800">Import requires Supabase.</p>
            ) : null}
            {csvPreviewOrders.length > 0 ? (
              <details className="rounded-md border border-zinc-200 bg-zinc-50">
                <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-zinc-800">
                  Preview import rows
                </summary>
                <div className="border-t border-zinc-200 bg-white">
                  <OrderTable orders={csvPreviewOrders} />
                </div>
              </details>
            ) : null}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={handleGenerateAiPlan}
                disabled={isGeneratingAiPlan || isImporting || hasPendingCsvImport}
                className="h-12 w-full rounded-md bg-teal-700 px-6 text-base font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50 sm:w-fit"
              >
                {isGeneratingAiPlan ? "Generating..." : "2. Generate AI Plan"}
              </button>
              <button
                type="button"
                onClick={handleCopyDailyPlan}
                disabled={!hasGeneratedPlan}
                className="h-11 w-full rounded-md border border-zinc-300 bg-white px-5 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 sm:w-fit"
              >
                3. Copy Daily Plan
              </button>
              <button
                type="button"
                onClick={handleSaveSchedule}
                disabled={!hasGeneratedPlan || isSaving}
                className="h-11 w-full rounded-md border border-zinc-300 bg-white px-5 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 sm:w-fit"
              >
                {isSaving ? "Saving..." : "4. Save Schedule"}
              </button>
            </div>
            {hasPendingCsvImport ? (
              <p className="text-sm text-amber-800">
                Import the selected CSV before generating a new plan.
              </p>
            ) : null}
            <p className="text-sm font-medium text-zinc-700">{saveTargetLabel}</p>
            <p className="text-xs text-zinc-500">
              SharePoint sync is coming later. For now, upload CSV.
            </p>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryCard label="Open orders" value={plan.summary.openOrders} />
          <SummaryCard
            label="Remaining tons"
            value={plan.summary.totalRemaining}
            format="number"
          />
          <SummaryCard
            label="Production days"
            value={plan.summary.estimatedProductionDays}
          />
          <SummaryCard
            label="Data warnings"
            value={hasGeneratedPlan ? plan.summary.warningCount : 0}
          />
        </section>

        {hasGeneratedPlan &&
        plan.summary.optionalAvailableOnGroundMissingCount > 0 ? (
          <p className="rounded-md border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-600">
            بعض الصفوف لا تحتوي على المتاح على الأرض، وتم تجاهلها لأنها ليست شرطًا
            للتخطيط الحالي.
          </p>
        ) : null}

        {aiPlan || aiValidation ? (
          <section className="rounded-lg border border-zinc-200 bg-white">
            <SectionHeader
              title="Recommended Production Plan"
              description="Validated production sequence for plant-manager review."
            />
            <div className="flex flex-col gap-5 px-5 py-5 text-sm text-zinc-700">
              <div className="grid gap-3 md:grid-cols-4">
                <StatusBadge
                  label="Validation"
                  value={
                    aiValidation?.valid
                      ? "Plan passed validation"
                      : "Plan rejected by validation"
                  }
                  tone={aiValidation?.valid ? "good" : "bad"}
                />
                <StatusBadge
                  label="Recommendation"
                  value={formatRecommendation(aiPlan?.recommendation)}
                />
                <StatusBadge
                  label="Total tons"
                  value={formatNumber(getAiPlanTotalTons(aiPlan))}
                />
                <StatusBadge
                  label="Production days"
                  value={String(aiPlan?.dayPlan.length ?? 0)}
                />
              </div>

              {plan.warnings.length > 0 ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-4">
                  <p className="font-semibold text-amber-950">
                    ملاحظات قبل التشغيل
                  </p>
                  <ul className="mt-2 flex flex-col gap-1 text-amber-900">
                    {plan.warnings.map((warning, index) => (
                      <li key={`${warning.rowNumber}-${warning.type}-${index}`}>
                        {warning.rowNumber}: {warning.message}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {aiValidation && aiValidation.errors.length > 0 ? (
                <div className="rounded-md border border-red-200 bg-red-50 p-4">
                  <p className="font-semibold text-red-950">Validation errors</p>
                  <ul className="mt-2 flex flex-col gap-1 text-red-800">
                    {aiValidation.errors.map((error) => (
                      <li key={error}>{error}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {aiPlan ? <AiPlanTable aiPlan={aiPlan} orders={orders} /> : null}

              {aiPlan ? (
                <div className="grid gap-3">
                  <CollapsedText
                    title="View sequence numbers"
                    text={aiPlan.suggestedSequence.join(" → ")}
                  />
                  <CollapsedText title="Rationale" text={aiPlan.rationale} />
                  <CollapsedList title="Tradeoffs" items={aiPlan.tradeoffs} />
                  <CollapsedList
                    title="Manager questions"
                    items={aiPlan.managerQuestions}
                  />
                  <CollapsedAiReasons aiPlan={aiPlan} />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        <details className="rounded-lg border border-zinc-200 bg-white">
          <summary className="cursor-pointer px-5 py-4 text-lg font-semibold text-zinc-950">
            More metrics
          </summary>
          <div className="grid gap-4 border-t border-zinc-200 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <SummaryCard label="Total orders" value={plan.summary.totalOrders} />
            <SummaryCard
              label="Completed"
              value={plan.summary.completedOrders}
            />
            <SummaryCard
              label="Required tons"
              value={plan.summary.totalRequired}
              format="number"
            />
            <SummaryCard
              label="Produced tons"
              value={plan.summary.totalProduced}
              format="number"
            />
            <SummaryCard
              label="Finished on floor tons"
              value={plan.summary.totalAvailableOnGround}
              format="number"
            />
            <SummaryCard
              label="Scheduled tons"
              value={plan.summary.totalScheduledTons}
              format="number"
            />
          </div>
        </details>

        <details className="rounded-lg border border-zinc-200 bg-white">
          <summary className="cursor-pointer px-5 py-4 text-lg font-semibold text-zinc-950">
            View imported order list
          </summary>
          <div className="border-t border-zinc-200">
            <OrderTable orders={orders} />
          </div>
        </details>

        <details className="rounded-lg border border-zinc-200 bg-white">
          <summary className="cursor-pointer px-5 py-4 text-lg font-semibold text-zinc-950">
            View machine assumptions
          </summary>
          <dl className="grid gap-4 border-t border-zinc-200 px-5 py-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <MachineFact
              label="Max width"
              value={`${plan.machineSettings.maxWidthMeters} m`}
            />
            <MachineFact
              label="Average capacity"
              value={`${plan.machineSettings.averageCapacityTonsPerDay} tons/day`}
            />
            <MachineFact label="Quantity unit" value="tons" />
            <MachineFact label="Product-specific speeds" value="not added yet" />
          </dl>
        </details>

        <details className="rounded-lg border border-zinc-200 bg-white">
          <summary className="cursor-pointer px-5 py-4 text-lg font-semibold text-zinc-950">
            View baseline details
          </summary>
          <div className="grid gap-6 border-t border-zinc-200 p-5 xl:grid-cols-[1.15fr_0.85fr]">
            <div className="rounded-lg border border-zinc-200 bg-white">
              <SectionHeader
                title="Daily Capacity Plan"
                description="Open orders are placed into days using the 100 tons/day average capacity; large orders may split across days."
              />
              {hasGeneratedPlan ? (
                <DailyPlanTable dailyPlans={plan.dailyPlans} />
              ) : (
                <EmptyState text="Generate a plan to see tons planned per day." />
              )}
            </div>
            <div className="rounded-lg border border-zinc-200 bg-white">
              <SectionHeader
                title="Data / Completion Warnings"
                description="Rows with missing available-on-ground values or quantity consistency issues."
              />
              {hasGeneratedPlan ? (
                <WarningsTable warnings={plan.warnings} />
              ) : (
                <EmptyState text="Data and completion warnings will appear after generation." />
              )}
            </div>
            <div className="rounded-lg border border-zinc-200 bg-white xl:col-span-2">
              <SectionHeader
                title="Generated Baseline Sequence"
                description="Deterministic fallback: open orders only, sorted by date with nearby matching items grouped together."
              />
              {hasGeneratedPlan ? (
                <SequenceTable orders={plan.scheduled} />
              ) : (
                <EmptyState text="Generate a baseline or AI plan to see the deterministic sequence." />
              )}
            </div>
          </div>
        </details>

        <section className="rounded-lg border border-zinc-200 bg-white">
          <SectionHeader
            title="Advanced"
            description="Developer and fallback actions. Most daily users can ignore this section."
          />
          <div className="flex flex-col gap-3 px-5 py-5 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={() => {
                setHasGeneratedPlan(true);
                setSaveMessage("");
                setExplanation("");
                setExplanationMessage("");
                setAiPlan(null);
                setAiValidation(null);
                setAiPlanMessage("");
              }}
              className="h-10 w-full rounded-md border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100 sm:w-fit"
            >
              Generate Baseline Plan
            </button>
            <button
              type="button"
              onClick={handleExplainPlan}
              disabled={!hasGeneratedPlan || isExplaining}
              className="h-10 w-full rounded-md border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 sm:w-fit"
            >
              {isExplaining ? "Explaining..." : "Explain Baseline Plan"}
            </button>
          </div>
        </section>

        {explanation ? (
          <section className="rounded-lg border border-zinc-200 bg-white">
            <SectionHeader
              title="AI Explanation"
              description="A plain-English readout of the generated plan. The schedule itself remains deterministic."
            />
            <div className="whitespace-pre-wrap px-5 py-5 text-sm leading-7 text-zinc-700">
              {explanation}
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}

function SectionHeader({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="border-b border-zinc-200 px-5 py-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-zinc-600">{description}</p>
    </div>
  );
}

function mapFactoryOrderRow(row: SupabaseFactoryOrderRow): FactoryOrder {
  return {
    id: row.id,
    rowNumber: row.row_number,
    orderDate: row.order_date,
    customerCode: row.customer_code,
    itemName: row.item_name,
    quantityRequired: toNumber(row.quantity_required),
    quantityProduced: toNumber(row.quantity_produced),
    quantityRemaining: toNumber(row.quantity_remaining),
    availableOnGround:
      row.available_on_ground === null || row.available_on_ground === undefined
        ? null
        : toNumber(row.available_on_ground),
  };
}

function buildScheduleItemsToSave({
  scheduleId,
  orders,
  baselineOrders,
  aiPlan,
  warningsByRow,
}: {
  scheduleId: string;
  orders: FactoryOrder[];
  baselineOrders: FactoryScheduledOrder[];
  aiPlan: AiPlanSuggestion | null;
  warningsByRow: Map<number, { type: FactoryWarning["type"]; message: string }>;
}) {
  const orderByRow = new Map(orders.map((order) => [order.rowNumber, order]));
  const rowsToSave = aiPlan
    ? aiPlan.suggestedSequence.map((rowNumber, index) => ({
        order: orderByRow.get(rowNumber),
        sequence: index + 1,
        rowNumber,
      }))
    : baselineOrders.map((order) => ({
        order,
        sequence: order.sequence,
        rowNumber: order.rowNumber,
      }));

  return rowsToSave.map(({ order, sequence, rowNumber }) => {
    const warning = warningsByRow.get(rowNumber);

    return {
      schedule_id: scheduleId,
      factory_order_id: order?.id ?? null,
      row_number: rowNumber,
      sequence_number: sequence,
      warning_type: warning?.type ?? null,
      warning_message: warning?.message ?? null,
    };
  });
}

function SummaryCard({
  label,
  value,
  format = "plain",
}: {
  label: string;
  value: number;
  format?: "plain" | "number";
}) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-5">
      <p className="text-sm font-medium text-zinc-600">{label}</p>
      <p className="mt-3 text-3xl font-semibold text-zinc-950">
        {format === "number" ? formatNumber(value) : value}
      </p>
    </div>
  );
}

function StatusBadge({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: string;
  tone?: "neutral" | "good" | "bad";
}) {
  const toneClasses = {
    neutral: "border-zinc-200 bg-zinc-50 text-zinc-800",
    good: "border-teal-200 bg-teal-50 text-teal-800",
    bad: "border-red-200 bg-red-50 text-red-800",
  };

  return (
    <div className={`rounded-md border p-4 ${toneClasses[tone]}`}>
      <p className="text-xs font-semibold uppercase tracking-wide">{label}</p>
      <p className="mt-2 text-base font-semibold">{value}</p>
    </div>
  );
}

function CollapsedText({ title, text }: { title: string; text: string }) {
  return (
    <details className="rounded-md border border-zinc-200 bg-zinc-50">
      <summary className="cursor-pointer px-4 py-3 font-semibold text-zinc-950">
        {title}
      </summary>
      <p className="border-t border-zinc-200 px-4 py-3 leading-6">{text}</p>
    </details>
  );
}

function CollapsedList({ title, items }: { title: string; items: string[] }) {
  return (
    <details className="rounded-md border border-zinc-200 bg-zinc-50">
      <summary className="cursor-pointer px-4 py-3 font-semibold text-zinc-950">
        {title}
      </summary>
      <ul className="flex flex-col gap-1 border-t border-zinc-200 px-4 py-3 leading-6">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </details>
  );
}

function CollapsedAiReasons({ aiPlan }: { aiPlan: AiPlanSuggestion }) {
  return (
    <details className="rounded-md border border-zinc-200 bg-zinc-50">
      <summary className="cursor-pointer px-4 py-3 font-semibold text-zinc-950">
        AI reasons per row
      </summary>
      <ul className="flex flex-col gap-1 border-t border-zinc-200 px-4 py-3 leading-6">
        {aiPlan.dayPlan.flatMap((day) =>
          day.orders.map((order, index) => (
            <li key={`${day.day}-${order.rowNumber}-${index}`}>
              Day {day.day}, row {order.rowNumber}, {formatNumber(order.tons)} tons:
              {" "}
              {order.reason}
            </li>
          )),
        )}
      </ul>
    </details>
  );
}

function CsvDiagnosticsPanel({
  diagnostics,
}: {
  diagnostics: CsvImportDiagnostics;
}) {
  return (
    <div className="grid gap-3 rounded-md border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-700 md:grid-cols-2">
      <div>
        <p className="font-semibold text-zinc-950">Detected header row</p>
        <p className="mt-1 leading-6">
          {diagnostics.detectedHeaderRowNumber ?? "Not found"}
        </p>
      </div>
      <div>
        <p className="font-semibold text-zinc-950">Detected headers</p>
        <p className="mt-1 leading-6">
          {diagnostics.rawHeaders.length > 0
            ? diagnostics.rawHeaders.join(", ")
            : "None"}
        </p>
      </div>
      <div>
        <p className="font-semibold text-zinc-950">Normalized headers</p>
        <p className="mt-1 leading-6">
          {diagnostics.normalizedHeaders.length > 0
            ? diagnostics.normalizedHeaders.join(", ")
            : "None"}
        </p>
      </div>
      <div>
        <p className="font-semibold text-zinc-950">Matched required headers</p>
        <p className="mt-1 leading-6">
          {diagnostics.detectedColumns.length > 0
            ? diagnostics.detectedColumns.join(", ")
            : "None"}
        </p>
      </div>
      <div>
        <p className="font-semibold text-zinc-950">Missing required headers</p>
        <p className="mt-1 leading-6">
          {diagnostics.missingColumns.length > 0
            ? diagnostics.missingColumns.join(", ")
            : "None"}
        </p>
      </div>
      <div>
        <p className="font-semibold text-zinc-950">Parsed row count</p>
        <p className="mt-1 leading-6">{diagnostics.parsedRowCount}</p>
      </div>
      <div>
        <p className="font-semibold text-zinc-950">Skipped rows</p>
        <p className="mt-1 leading-6">{diagnostics.skippedRowsCount}</p>
      </div>
      <div>
        <p className="font-semibold text-zinc-950">Skipped footer rows</p>
        <p className="mt-1 leading-6">{diagnostics.skippedFooterRowsCount}</p>
      </div>
      <div>
        <p className="font-semibold text-zinc-950">Parse error row</p>
        <p className="mt-1 leading-6">
          {diagnostics.parseErrorRowNumber ?? "None"}
        </p>
      </div>
      <div>
        <p className="font-semibold text-zinc-950">Parse error reason</p>
        <p className="mt-1 leading-6">
          {diagnostics.parseErrorReason ?? "None"}
        </p>
      </div>
    </div>
  );
}

function AiPlanTable({
  aiPlan,
  orders,
}: {
  aiPlan: AiPlanSuggestion;
  orders: FactoryOrder[];
}) {
  const orderByRow = new Map(orders.map((order) => [order.rowNumber, order]));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1 rounded-md border border-zinc-200 bg-zinc-50 p-4">
        {aiPlan.dayPlan.map((day) => (
          <p key={day.day} className="font-semibold text-zinc-950">
            اليوم {day.day}: إجمالي {formatNumber(day.totalTons)} طن من أصل 100 طن
          </p>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-zinc-100 text-xs font-semibold uppercase tracking-wide text-zinc-600">
            <tr>
              <th className="px-5 py-3">اليوم</th>
              <th className="px-5 py-3">الترتيب</th>
              <th className="px-5 py-3">مسلسل</th>
              <th className="px-5 py-3">الصنف</th>
              <th className="px-5 py-3">العميل</th>
              <th className="px-5 py-3 text-right">طن</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {aiPlan.dayPlan.flatMap((day) =>
              day.orders.map((order, index) => {
                const sourceOrder = orderByRow.get(order.rowNumber);

                return (
                  <tr key={`${day.day}-${order.rowNumber}-${index}`}>
                    <td className="px-5 py-4 font-medium">اليوم {day.day}</td>
                    <td className="px-5 py-4">{index + 1}</td>
                    <td className="px-5 py-4">
                      مسلسل {order.rowNumber}
                      {order.isSplit ? (
                        <span className="ml-2 text-xs text-zinc-500">
                          - جزء
                        </span>
                      ) : null}
                    </td>
                    <td className="px-5 py-4">{sourceOrder?.itemName ?? "-"}</td>
                    <td className="px-5 py-4">
                      {sourceOrder?.customerCode ?? "-"}
                    </td>
                    <td className="px-5 py-4 text-right">
                      {formatNumber(order.tonsScheduled)}
                    </td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function getAiPlanTotalTons(aiPlan: AiPlanSuggestion | null) {
  return (
    aiPlan?.dayPlan.reduce((total, day) => total + day.totalTons, 0) ?? 0
  );
}

function formatRecommendation(
  recommendation: AiPlanSuggestion["recommendation"] | undefined,
) {
  if (recommendation === "use_ai_plan") {
    return "الخطة المقترحة جاهزة للاستخدام";
  }

  if (recommendation === "needs_manager_review") {
    return "تحتاج مراجعة المدير";
  }

  return "لا توجد خطة بعد";
}

function MachineFact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-medium text-zinc-600">{label}</dt>
      <dd className="mt-1 text-base font-semibold text-zinc-950">{value}</dd>
    </div>
  );
}

function OrderTable({ orders }: { orders: FactoryOrder[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[980px] text-left text-sm">
        <thead className="bg-zinc-100 text-xs font-semibold uppercase tracking-wide text-zinc-600">
          <tr>
            {arabicColumns.map((column) => (
              <th key={column} className="px-5 py-3">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {orders.map((order) => (
            <tr key={order.rowNumber}>
              <OrderCells order={order} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SequenceTable({ orders }: { orders: FactoryScheduledOrder[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1280px] text-left text-sm">
        <thead className="bg-zinc-100 text-xs font-semibold uppercase tracking-wide text-zinc-600">
          <tr>
            <th className="px-5 py-3">Sequence</th>
            <th className="px-5 py-3">Planned day</th>
            {arabicColumns.map((column) => (
              <th key={column} className="px-5 py-3">
                {column}
              </th>
            ))}
            <th className="px-5 py-3 text-right">Tons scheduled</th>
            <th className="px-5 py-3 text-right">Day cumulative</th>
            <th className="px-5 py-3 text-right">Day capacity left</th>
            <th className="px-5 py-3">Reasons</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {orders.map((order, index) => (
            <tr key={`${order.rowNumber}-${index}`}>
              <td className="px-5 py-4 font-semibold">{order.sequence}</td>
              <td className="px-5 py-4 font-medium">{order.plannedDayLabel}</td>
              <OrderCells order={order} />
              <td className="px-5 py-4 text-right">
                {formatNumber(order.tonsScheduled)}
              </td>
              <td className="px-5 py-4 text-right">
                {formatNumber(order.cumulativeTonsForDay)}
              </td>
              <td className="px-5 py-4 text-right">
                {formatNumber(order.remainingDayCapacity)}
              </td>
              <td className="px-5 py-4">
                <ul className="flex max-w-sm flex-col gap-1 text-xs leading-5 text-zinc-600">
                  {order.splitSegmentCount > 1 ? (
                    <li>
                      Segment {order.splitSegment} of {order.splitSegmentCount};
                      {" "}
                      {formatNumber(order.remainingTonsAfterSegment)} tons left
                      after this segment
                    </li>
                  ) : null}
                  {order.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DailyPlanTable({
  dailyPlans,
}: {
  dailyPlans: {
    plannedDay: number;
    plannedDayLabel: string;
    totalTons: number;
    remainingCapacity: number;
  }[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-sm">
        <thead className="bg-zinc-100 text-xs font-semibold uppercase tracking-wide text-zinc-600">
          <tr>
            <th className="px-5 py-3">Day</th>
            <th className="px-5 py-3 text-right">Tons planned</th>
            <th className="px-5 py-3 text-right">Capacity left</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {dailyPlans.map((day) => (
            <tr key={day.plannedDay}>
              <td className="px-5 py-4 font-medium">{day.plannedDayLabel}</td>
              <td className="px-5 py-4 text-right">
                {formatNumber(day.totalTons)}
              </td>
              <td className="px-5 py-4 text-right">
                {formatNumber(day.remainingCapacity)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WarningsTable({ warnings }: { warnings: FactoryWarning[] }) {
  if (warnings.length === 0) {
    return <EmptyState text="No data or completion warnings for the current open orders." />;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] text-left text-sm">
        <thead className="bg-zinc-100 text-xs font-semibold uppercase tracking-wide text-zinc-600">
          <tr>
            <th className="px-5 py-3">مسلسل</th>
            <th className="px-5 py-3">تاريخ الطلبية</th>
            <th className="px-5 py-3">كود العميل</th>
            <th className="px-5 py-3">الصنف</th>
            <th className="px-5 py-3">Data issue</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {warnings.map((warning, index) => (
            <tr key={`${warning.rowNumber}-${warning.type}-${index}`}>
              <td className="px-5 py-4 font-medium">{warning.rowNumber}</td>
              <td className="px-5 py-4">{formatDateOnly(warning.orderDate)}</td>
              <td className="px-5 py-4">{warning.customerCode}</td>
              <td className="px-5 py-4">{warning.itemName}</td>
              <td className="px-5 py-4 text-amber-800">{warning.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OrderCells({ order }: { order: FactoryOrder }) {
  return (
    <>
      <td className="px-5 py-4 font-medium">{order.rowNumber}</td>
      <td className="px-5 py-4">{formatDateOnly(order.orderDate)}</td>
      <td className="px-5 py-4">{order.customerCode}</td>
      <td className="px-5 py-4">{order.itemName}</td>
      <td className="px-5 py-4 text-right">
        {formatNumber(order.quantityRequired)}
      </td>
      <td className="px-5 py-4 text-right">
        {formatNumber(order.quantityProduced)}
      </td>
      <td className="px-5 py-4 text-right">
        {formatNumber(order.quantityRemaining)}
      </td>
      <td className="px-5 py-4 text-right">
        {order.availableOnGround === null || order.availableOnGround === undefined
          ? "غير مسجل"
          : formatNumber(order.availableOnGround)}
      </td>
    </>
  );
}

function EmptyState({ text }: { text: string }) {
  return <p className="px-5 py-8 text-sm text-zinc-500">{text}</p>;
}

function formatDateOnly(dateString: string) {
  const [year, month, day] = dateString.split("-").map(Number);
  const monthLabel = monthLabels[month - 1];

  if (!year || !monthLabel || !day) {
    return dateString;
  }

  return `${monthLabel} ${day}`;
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en").format(value);
}

function toNumber(value: number | string) {
  return typeof value === "number" ? value : Number(value);
}
