import { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AllowedToolName, executeAllowedTool, ToolSchemas } from './askTools.js';

const ToolSelectionSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('OK'),
    tool: z.enum([
      'get_sales_summary',
      'get_department_sales',
      'get_tender_breakdown',
      'get_exception_summary',
      'get_reconciliation_status',
      'get_business_account_summary',
    ]),
    params: z.record(z.string(), z.unknown()),
  }),
  z.object({
    status: z.literal('UNSUPPORTED'),
    reason: z.string().min(1),
  }),
]);

const ASK_PROMPT = `You are a router for Brightleaf Market retail operations data (stores BL01 and BL02, period 2026-10-01 to 2026-10-14).
Select ONE safe tool from the allowlist below to answer the user's question, or return UNSUPPORTED if the data/tools cannot answer it.
Never invent SQL. Return ONLY valid JSON.

Available tools:
1. get_sales_summary: { "storeId"?: "BL01"|"BL02", "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD" }
2. get_department_sales: { "storeId"?: "BL01"|"BL02", "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "departmentCode"?: "10".."99" }
3. get_tender_breakdown: { "storeId"?: "BL01"|"BL02", "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD" }
4. get_exception_summary: { "storeId"?: "BL01"|"BL02", "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD" }
5. get_reconciliation_status: { "storeId": "BL01"|"BL02", "date": "YYYY-MM-DD" }
6. get_business_account_summary: { "accountId"?: "BA-0001" }

Response JSON format:
{ "status": "OK", "tool": "<tool_name>", "params": { ... } }
OR
{ "status": "UNSUPPORTED", "reason": "<clear explanation>" }`;

function fallbackRouteQuestion(question: string): z.infer<typeof ToolSelectionSchema> {
  const q = question.toLowerCase();
  const storeId = q.includes('bl01') || q.includes('riverside')
    ? 'BL01'
    : q.includes('bl02') || q.includes('old town')
      ? 'BL02'
      : undefined;

  const dateMatches = q.match(/\b2026-10-\d{2}\b/g) ?? [];
  const startDate = dateMatches[0] ?? '2026-10-01';
  const endDate = dateMatches[1] ?? dateMatches[0] ?? '2026-10-14';

  if (q.includes('void') || q.includes('refund') || q.includes('cancel') || q.includes('no-sale') || q.includes('no sale')) {
    return { status: 'OK', tool: 'get_exception_summary', params: { storeId, startDate, endDate } };
  }
  if (q.includes('tender') || q.includes('cash') || q.includes('card') || q.includes('apple pay') || q.includes('mobile')) {
    return { status: 'OK', tool: 'get_tender_breakdown', params: { storeId, startDate, endDate } };
  }
  if (q.includes('reconcil') || q.includes('mismatch')) {
    return {
      status: 'OK',
      tool: 'get_reconciliation_status',
      params: { storeId: storeId ?? 'BL01', date: startDate },
    };
  }
  if (q.includes('account') || q.includes('clinic') || q.includes('realty')) {
    return { status: 'OK', tool: 'get_business_account_summary', params: {} };
  }
  if (q.includes('department') || q.includes('bakery') || q.includes('coffee') || q.includes('grocery')) {
    const deptCode = q.includes('bakery')
      ? '12'
      : q.includes('coffee')
        ? '10'
        : q.includes('grocery')
          ? '21'
          : undefined;
    return {
      status: 'OK',
      tool: 'get_department_sales',
      params: { storeId, startDate, endDate, departmentCode: deptCode },
    };
  }
  if (q.includes('sale') || q.includes('revenue') || q.includes('basket') || q.includes('store')) {
    return { status: 'OK', tool: 'get_sales_summary', params: { storeId, startDate, endDate } };
  }
  return {
    status: 'UNSUPPORTED',
    reason:
      'Question could not be mapped to available store operations data (sales, departments, tenders, exceptions, reconciliation, or business accounts).',
  };
}

async function selectToolWithAI(question: string): Promise<z.infer<typeof ToolSelectionSchema>> {
  const provider = (process.env.AI_PROVIDER ?? 'gemini').toLowerCase();
  const geminiKey = process.env.GEMINI_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;

  const hasValidKey =
    (provider === 'gemini' && geminiKey && geminiKey !== 'your-gemini-api-key-here') ||
    (provider === 'openai' && openaiKey && openaiKey !== 'your-openai-api-key-here');

  if (!hasValidKey) {
    return fallbackRouteQuestion(question);
  }

  try {
    let rawText = '';
    if (provider === 'openai') {
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL ?? 'gpt-4o-mini',
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: ASK_PROMPT },
            { role: 'user', content: question },
          ],
        }),
      });
      const json = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawText = json.choices?.[0]?.message?.content ?? '';
    } else {
      const model = process.env.GEMINI_MODEL ?? 'gemini-2.5-flash';
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${ASK_PROMPT}\n\nQuestion: ${question}` }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json' },
          }),
        }
      );
      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      rawText = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    }

    const cleaned = rawText
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '');
    return ToolSelectionSchema.parse(JSON.parse(cleaned));
  } catch {
    return fallbackRouteQuestion(question);
  }
}

export async function askYourStores(prisma: PrismaClient, question: string) {
  const trimmed = question.trim();
  if (!trimmed) {
    throw new Error('Question cannot be empty');
  }

  const selection = await selectToolWithAI(trimmed);

  if (selection.status === 'UNSUPPORTED') {
    await prisma.askQueryLog.create({
      data: {
        question: trimmed,
        selectedTool: 'UNSUPPORTED',
        validatedParams: {},
        result: { reason: selection.reason } as Prisma.InputJsonValue,
      },
    });
    return {
      question: trimmed,
      supported: false,
      selectedTool: null,
      validatedParams: null,
      answer: selection.reason,
      columns: [] as string[],
      rows: [] as Array<Record<string, string | number>>,
    };
  }

  const toolName: AllowedToolName = selection.tool;
  // Validate params strictly against the tool's Zod schema before executing
  const schema = ToolSchemas[toolName];
  const validatedParams = schema.parse(selection.params);
  const toolResult = await executeAllowedTool(prisma, toolName, validatedParams);

  await prisma.askQueryLog.create({
    data: {
      question: trimmed,
      selectedTool: toolName,
      validatedParams: toolResult.params as Prisma.InputJsonValue,
      result: { rowCount: toolResult.rows.length } as Prisma.InputJsonValue,
    },
  });

  return {
    question: trimmed,
    supported: true,
    selectedTool: toolResult.tool,
    validatedParams: toolResult.params,
    answer: toolResult.summaryText,
    columns: toolResult.columns,
    rows: toolResult.rows,
  };
}
