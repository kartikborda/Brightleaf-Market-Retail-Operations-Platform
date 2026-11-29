import { describe, it, expect, afterAll } from 'vitest';
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { ExtractedInvoiceSchema } from '../src/invoices/invoiceExtractor.js';
import {
  calculateMarginPercent,
  calculateUnitCost,
  matchInvoiceLine,
  suggestSellingPrice,
  validateInvoiceArithmetic,
} from '../src/invoices/invoiceService.js';
import { toDecimal } from '../src/lib/money.js';
import { ToolSchemas } from '../src/ask/askTools.js';
import { askYourStores } from '../src/ask/askService.js';

const prisma = new PrismaClient();

describe('Module 5A & 5B: Invoice Capture & Ask Your Stores', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('validates extracted invoice schema and rejects malformed data', () => {
    const valid = ExtractedInvoiceSchema.parse({
      supplierName: 'Greenline Household Supply',
      invoiceNumber: 'GHS-30418',
      invoiceDate: '2026-10-09',
      fees: '0.00',
      discounts: '0.00',
      invoiceTotal: '36.00',
      lines: [
        {
          lineNo: 1,
          itemCode: '037000002017',
          description: 'Paper Towels 2 Roll',
          caseQuantity: 1,
          unitsPerCase: 12,
          caseCost: '36.00',
          lineTotal: '36.00',
        },
      ],
    });
    expect(valid.lines).toHaveLength(1);

    expect(() =>
      ExtractedInvoiceSchema.parse({ supplierName: 'Bad', invoiceDate: 'not-a-date' })
    ).toThrow();
  });

  it('computes unit cost, line/invoice total checks, margin, and suggested price deterministically', () => {
    const unitCost = calculateUnitCost(toDecimal('36.00'), 12);
    expect(unitCost.toFixed(4)).toBe('3.0000');

    const margin = calculateMarginPercent(toDecimal('4.99'), unitCost);
    expect(margin?.toFixed(2)).toBe('39.88');

    const suggested = suggestSellingPrice(unitCost, toDecimal('40'));
    expect(suggested.toFixed(2)).toBe('5.00');

    const check = validateInvoiceArithmetic({
      supplierName: 'Test',
      invoiceNumber: 'T-1',
      invoiceDate: '2026-10-09',
      fees: '0.00',
      discounts: '0.00',
      invoiceTotal: '100.00',
      lines: [
        {
          lineNo: 1,
          itemCode: null,
          description: 'AA Batteries 4pk',
          caseQuantity: '3',
          unitsPerCase: 6,
          caseCost: '25.20',
          lineTotal: '75.60',
        },
      ],
    });
    expect(check.lineChecks[0].lineTotalMatches).toBe(true);
    expect(check.invoiceTotalMatches).toBe(false);
    expect(check.invoiceTotalDifference).toBe('24.40');
  });

  it('matches invoice lines by exact item code and abbreviated fuzzy description', async () => {
    const exact = await matchInvoiceLine(prisma, '037000002017', 'Paper Towels 2 Roll');
    expect(exact.matchStatus).toBe('EXACT_CODE');
    expect(exact.best?.confidence).toBe(1.0);

    const fuzzy = await matchInvoiceLine(prisma, null, 'WHL MILK 1/2G');
    expect(fuzzy.matchStatus).toBe('FUZZY_MATCH');
    expect(fuzzy.best?.itemCode).toBe('070420000645');
  });

  it('enforces strict Zod allowlist for Ask Your Stores tools (no raw SQL)', async () => {
    expect(() =>
      ToolSchemas.get_sales_summary.parse({
        storeId: 'BL99',
        startDate: '2026-10-01',
        endDate: '2026-10-14',
      })
    ).toThrow();

    const ans = await askYourStores(prisma, 'How did bakery sales do from 2026-10-01 to 2026-10-14?');
    expect(ans.supported).toBe(true);
    expect(ans.selectedTool).toBe('get_department_sales');

    const unsup = await askYourStores(prisma, 'What is the weather forecast tomorrow?');
    expect(unsup.supported).toBe(false);
  });
});
