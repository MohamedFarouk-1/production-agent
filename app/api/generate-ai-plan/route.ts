import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  buildDayPlanFromSequence,
  validateAiPlanSuggestion,
} from "@/lib/planValidation";
import type {
  AiPlanSuggestion,
  AiPlanValidationResult,
  FactoryOrder,
  FactoryScheduleResult,
  FactoryWarning,
  MachineSettings,
} from "@/types/production";

export const runtime = "nodejs";

type GenerateAiPlanRequest = {
  orders: FactoryOrder[];
  machineSettings: MachineSettings;
  warnings: FactoryWarning[];
  baselinePlan?: FactoryScheduleResult;
};

type GenerateAiPlanResponse = {
  aiPlan: AiPlanSuggestion | null;
  validation: AiPlanValidationResult;
  message?: string;
};

type OpenAIResponse = {
  output_text?: string;
  output?: Array<{
    content?: Array<{
      text?: string;
    }>;
  }>;
  error?: {
    message?: string;
  };
};

export async function POST(request: Request) {
  const apiKey = process.env.OPENAI_API_KEY;
  const selectedModel = process.env.OPENAI_MODEL || "gpt-5.4-mini";
  const reasoningEffort = process.env.OPENAI_REASONING_EFFORT || "medium";
  const temperature = getSupportedTemperature(selectedModel);

  if (!apiKey) {
    return Response.json(
      {
        aiPlan: null,
        validation: {
          valid: false,
          errors: ["OPENAI_API_KEY is not configured."],
        },
      } satisfies GenerateAiPlanResponse,
      { status: 500 },
    );
  }

  const body = (await request.json()) as GenerateAiPlanRequest;
  const rules = await readFile(
    path.join(process.cwd(), "docs/production-planning-rules.md"),
    "utf8",
  );
  const openOrders = body.orders.filter((order) => order.quantityRemaining > 0);

  if (process.env.NODE_ENV === "development") {
    console.info("AI plan model configuration", {
      model: selectedModel,
      reasoningEffort,
    });
  }

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: selectedModel,
      reasoning: {
        effort: reasoningEffort,
      },
      ...(temperature === undefined ? {} : { temperature }),
      instructions:
        "You are a production planning assistant. Return JSON only. Do not include markdown. You may make planning judgment calls, but you must not invent, remove, or alter orders. Use only rowNumber values from the provided open orders.",
      text: {
        format: {
          type: "json_schema",
          name: "production_sequence_plan",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            required: [
              "recommendation",
              "rationale",
              "suggestedSequence",
              "tradeoffs",
              "managerQuestions",
            ],
            properties: {
              recommendation: {
                type: "string",
                enum: ["use_ai_plan", "needs_manager_review"],
              },
              rationale: {
                type: "string",
              },
              suggestedSequence: {
                type: "array",
                items: {
                  type: "number",
                },
              },
              tradeoffs: {
                type: "array",
                items: {
                  type: "string",
                },
              },
              managerQuestions: {
                type: "array",
                items: {
                  type: "string",
                },
              },
            },
          },
        },
      },
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: buildPrompt({
                rules,
                orders: body.orders,
                openOrders,
                machineSettings: body.machineSettings,
                warnings: body.warnings,
                baselinePlan: body.baselinePlan,
              }),
            },
          ],
        },
      ],
    }),
  });

  const result = await parseOpenAIResponse(response);

  if (!response.ok) {
    const errorMessage = result.error?.message ?? "OpenAI request failed.";

    return Response.json(
      {
        aiPlan: null,
        validation: {
          valid: false,
          errors: [
            `OpenAI request failed for model ${selectedModel}: ${errorMessage}`,
          ],
        },
        message: "AI plan request failed",
      } satisfies GenerateAiPlanResponse,
      { status: response.status },
    );
  }

  const parsedPlan = parseAiPlan(extractOutputText(result));

  if (!parsedPlan) {
    return Response.json({
      aiPlan: null,
      validation: {
        valid: false,
        errors: ["AI plan response was not valid JSON."],
      },
      message: "AI plan rejected by validation",
    } satisfies GenerateAiPlanResponse);
  }

  const deterministicDayPlan = buildDayPlanFromSequence(
    openOrders,
    parsedPlan.suggestedSequence,
    body.machineSettings,
  );
  const aiPlan = {
    ...parsedPlan,
    dayPlan: deterministicDayPlan,
  };
  const validation = validateAiPlanSuggestion(
    openOrders,
    aiPlan.suggestedSequence,
    body.machineSettings.averageCapacityTonsPerDay,
    aiPlan.dayPlan,
  );

  return Response.json({
    aiPlan,
    validation,
    message: validation.valid ? undefined : "AI plan rejected by validation",
  } satisfies GenerateAiPlanResponse);
}

function buildPrompt(input: {
  rules: string;
  orders: FactoryOrder[];
  openOrders: FactoryOrder[];
  machineSettings: MachineSettings;
  warnings: FactoryWarning[];
  baselinePlan?: FactoryScheduleResult;
}) {
  return JSON.stringify(
    {
      rules: input.rules,
      requiredJsonShape: {
        recommendation: "use_ai_plan | needs_manager_review",
        rationale: "string",
        suggestedSequence: ["rowNumber", "rowNumber"],
        tradeoffs: ["string"],
        managerQuestions: ["string"],
      },
      planningInstructions: [
        "Return only the recommended rowNumber sequence for all open orders. The system will build the day-by-day plan and split quantities deterministically.",
        "Include every open order exactly once in suggestedSequence. suggestedSequence is the priority order, not the split segment list.",
        "Exclude completed orders where quantityRemaining <= 0.",
        "Focus on sequencing only. Do not build dayPlan.",
        "Do not do exact capacity arithmetic. The system enforces 100 tons/day capacity and split quantities in code.",
        "Use needs_manager_review if the sequence requires manager judgment.",
        "Treat oldest open order as the strongest normal priority.",
        "Use urgent/important customer as rank 2 only if a manual priority or urgency field exists and is marked. In the current CSV shape this field is unavailable, so mention that it is unavailable rather than inventing it.",
        "Consider larger المتبقي as rank 3.",
        "Use same الصنف grouping within 3 days as rank 4.",
        "Respect the weekly rhythm where possible: Sunday off; Monday starts with 12 tons of Fluting 110 عادي; after that switch to Fluting مميز, any gramages; continue عادي if عادي orders remain; Thursday to Saturday should focus on Testliner.",
        "If no actual calendar start date is provided, consider weekly rhythm in sequencing only and explain any hard date limitation in tradeoffs.",
        "Do not invent missing width, GSM / gram weight, reel width, roll width, or urgency fields if they do not exist in the current CSV/orders.",
        "Do not add changeover time penalties. Changeover duration is pending confirmation from Tarek.",
        "Do not use product-specific speeds yet; use the average 100 tons/day capacity.",
      ],
      machineSettings: input.machineSettings,
      warnings: input.warnings,
      originalOrders: input.orders,
      openOrders: input.openOrders,
      baselinePlan: input.baselinePlan,
    },
    null,
    2,
  );
}

function parseAiPlan(text: string): AiPlanSuggestion | null {
  try {
    const parsed = JSON.parse(text) as AiPlanSuggestion;

    if (
      !parsed ||
      !Array.isArray(parsed.suggestedSequence) ||
      !Array.isArray(parsed.tradeoffs) ||
      !Array.isArray(parsed.managerQuestions) ||
      (parsed.recommendation !== "use_ai_plan" &&
        parsed.recommendation !== "needs_manager_review")
    ) {
      return null;
    }

    return {
      ...parsed,
      dayPlan: [],
    };
  } catch {
    return null;
  }
}

function extractOutputText(response: OpenAIResponse) {
  if (response.output_text) {
    return response.output_text;
  }

  return (
    response.output
      ?.flatMap((item) => item.content ?? [])
      .map((content) => content.text)
      .filter(Boolean)
      .join("\n") ?? ""
  );
}

async function parseOpenAIResponse(response: Response): Promise<OpenAIResponse> {
  const responseText = await response.text();

  try {
    return JSON.parse(responseText) as OpenAIResponse;
  } catch {
    return {
      error: {
        message: responseText || "OpenAI returned a non-JSON response.",
      },
    };
  }
}

function getSupportedTemperature(model: string) {
  if (!process.env.OPENAI_TEMPERATURE || !modelSupportsTemperature(model)) {
    return undefined;
  }

  const temperature = Number(process.env.OPENAI_TEMPERATURE);

  return Number.isFinite(temperature) ? temperature : undefined;
}

function modelSupportsTemperature(model: string) {
  return !model.startsWith("gpt-5.4-mini");
}
