import fs from 'node:fs';
import { z } from 'zod';

export const ExtractedLineSchema = z.object({
  lineNo: z.number().int().positive(),
  itemCode: z.string().nullable().optional(),
  description: z.string().min(1),
  caseQuantity: z.union([z.number(), z.string()]).transform((v) => String(v)),
  unitsPerCase: z.number().int().positive(),
  caseCost: z.union([z.number(), z.string()]).transform((v) => String(v)),
  lineTotal: z.union([z.number(), z.string()]).transform((v) => String(v)),
});

export const ExtractedInvoiceSchema = z.object({
  supplierName: z.string().min(1),
  invoiceNumber: z.string().min(1),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fees: z.union([z.number(), z.string()]).default('0.00').transform((v) => String(v)),
  discounts: z.union([z.number(), z.string()]).default('0.00').transform((v) => String(v)),
  invoiceTotal: z.union([z.number(), z.string()]).transform((v) => String(v)),
  lines: z.array(ExtractedLineSchema).min(1),
});

export type ExtractedInvoice = z.infer<typeof ExtractedInvoiceSchema>;

const INVOICE_PROMPT = `Extract structured data from this supplier invoice.
Return ONLY valid JSON matching this exact schema (no markdown fences):
{
  "supplierName": "string",
  "invoiceNumber": "string",
  "invoiceDate": "YYYY-MM-DD",
  "fees": "0.00",
  "discounts": "0.00",
  "invoiceTotal": "0.00",
  "lines": [
    {
      "lineNo": 1,
      "itemCode": "string or null if not printed",
      "description": "string",
      "caseQuantity": "number or string (e.g. 1 or 3)",
      "unitsPerCase": 12,
      "caseCost": "0.00",
      "lineTotal": "0.00"
    }
  ]
}
Rules:
- Read hand-written corrections carefully (e.g. crossed-out quantities).
- Do NOT invent item codes if none are printed.
- Convert dates like MM/DD/YYYY to YYYY-MM-DD.`;

function getMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  return 'image/jpeg';
}

function stripJsonFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

export async function extractInvoiceWithAI(filePath: string): Promise<ExtractedInvoice> {
  const provider = (process.env.AI_PROVIDER ?? 'gemini').toLowerCase();
  const base64Data = fs.readFileSync(filePath).toString('base64');
  const mimeType = getMimeType(filePath);

  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const rawText =
        provider === 'openai'
          ? await callOpenAiVision(base64Data, mimeType)
          : await callGeminiVision(base64Data, mimeType);
      const parsedJson = JSON.parse(stripJsonFences(rawText));
      return ExtractedInvoiceSchema.parse(parsedJson);
    } catch (err) {
      lastError = err as Error;
    }
  }
  throw new Error(`Invoice AI extraction failed after 2 attempts: ${lastError?.message}`);
}

async function callGeminiVision(base64Data: string, mimeType: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'your-gemini-api-key-here') {
    throw new Error('GEMINI_API_KEY is not configured in .env');
  }
  const model = process.env.GEMINI_MODEL ?? 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: INVOICE_PROMPT },
            { inline_data: { mime_type: mimeType, data: base64Data } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!resp.ok) {
    throw new Error(`Gemini API HTTP ${resp.status}: ${await resp.text()}`);
  }
  const data = (await resp.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Empty response from Gemini API');
  return text;
}

async function callOpenAiVision(base64Data: string, mimeType: string): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || apiKey === 'your-openai-api-key-here') {
    throw new Error('OPENAI_API_KEY is not configured in .env');
  }
  if (mimeType === 'application/pdf') {
    throw new Error('OpenAI vision endpoint requires image input; use AI_PROVIDER=gemini for PDFs.');
  }
  const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: INVOICE_PROMPT },
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Data}` } },
          ],
        },
      ],
    }),
  });

  if (!resp.ok) {
    throw new Error(`OpenAI API HTTP ${resp.status}: ${await resp.text()}`);
  }
  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('Empty response from OpenAI API');
  return text;
}
