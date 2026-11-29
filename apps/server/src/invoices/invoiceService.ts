import { Decimal } from 'decimal.js';
import { Prisma, PrismaClient } from '@prisma/client';
import { formatMoney, roundMoney, toDecimal } from '../lib/money.js';
import { ExtractedInvoice, extractInvoiceWithAI } from './invoiceExtractor.js';
import { parseBusinessDate } from '../lib/dates.js';

export interface ProductCandidate {
  itemCode: string;
  variant: string;
  description: string;
  price: string;
  departmentCode: string;
  confidence: number;
  matchType: 'EXACT_CODE' | 'FUZZY';
}

const ABBREV_MAP: Record<string, string> = {
  whl: 'whole',
  mlk: 'milk',
  grk: 'greek',
  yog: 'yogurt',
  pln: 'plain',
  ched: 'cheddar',
  blk: 'block',
  sltd: 'salted',
  crm: 'cream',
  chs: 'cheese',
  lg: 'large',
  dz: 'dozen',
  choc: 'chocolate',
  org: 'organic',
};

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/1\/2g/g, 'half gallon')
    .replace(/(\d+)z\b/g, '$1oz')
    .replace(/1#/g, '1lb')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => ABBREV_MAP[t] ?? t);
}

export function scoreDescriptionSimilarity(a: string, b: string): number {
  const ta = new Set(tokenize(a));
  const tb = new Set(tokenize(b));
  if (ta.size === 0 || tb.size === 0) return 0;

  let overlap = 0;
  for (const t of ta) {
    if (tb.has(t)) overlap++;
  }
  // Dice coefficient on expanded tokens
  return Number(((2 * overlap) / (ta.size + tb.size)).toFixed(4));
}

export function calculateUnitCost(caseCost: Decimal, unitsPerCase: number): Decimal {
  if (unitsPerCase <= 0) throw new Error('unitsPerCase must be > 0');
  return caseCost.dividedBy(unitsPerCase).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

export function calculateMarginPercent(sellingPrice: Decimal, unitCost: Decimal): Decimal | null {
  if (sellingPrice.lte(0)) return null;
  return sellingPrice
    .minus(unitCost)
    .dividedBy(sellingPrice)
    .times(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function suggestSellingPrice(unitCost: Decimal, targetMarginPercent: Decimal): Decimal {
  if (targetMarginPercent.lt(0) || targetMarginPercent.gte(100)) {
    throw new Error('Target margin must be >= 0% and < 100%');
  }
  const divisor = new Decimal(1).minus(targetMarginPercent.dividedBy(100));
  return roundMoney(unitCost.dividedBy(divisor));
}

export async function matchInvoiceLine(
  prisma: PrismaClient,
  itemCode: string | null | undefined,
  description: string,
  storeId = 'BL01'
): Promise<{
  best: ProductCandidate | null;
  candidates: ProductCandidate[];
  matchStatus: 'EXACT_CODE' | 'FUZZY_MATCH' | 'NEW_ITEM';
}> {
  const catalog = await prisma.priceListItem.findMany({
    where: { storeId },
    orderBy: [{ itemCode: 'asc' }, { variant: 'asc' }],
  });

  if (itemCode) {
    const exact = catalog.find((c) => c.itemCode === itemCode.trim());
    if (exact) {
      const candidate: ProductCandidate = {
        itemCode: exact.itemCode,
        variant: exact.variant,
        description: exact.description,
        price: exact.price.toFixed(2),
        departmentCode: exact.departmentCode,
        confidence: 1.0,
        matchType: 'EXACT_CODE',
      };
      return { best: candidate, candidates: [candidate], matchStatus: 'EXACT_CODE' };
    }
  }

  const scored: ProductCandidate[] = catalog
    .map((c) => ({
      itemCode: c.itemCode,
      variant: c.variant,
      description: c.description,
      price: c.price.toFixed(2),
      departmentCode: c.departmentCode,
      confidence: scoreDescriptionSimilarity(description, c.description),
      matchType: 'FUZZY' as const,
    }))
    .filter((c) => c.confidence > 0.2)
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);

  const best = scored[0] ?? null;
  const matchStatus = best && best.confidence >= 0.5 ? 'FUZZY_MATCH' : 'NEW_ITEM';
  return { best, candidates: scored, matchStatus };
}

export function validateInvoiceArithmetic(extracted: ExtractedInvoice) {
  const lineChecks = extracted.lines.map((l) => {
    const qty = toDecimal(l.caseQuantity);
    const cost = toDecimal(l.caseCost);
    const reportedLineTotal = toDecimal(l.lineTotal);
    const expectedLineTotal = roundMoney(qty.times(cost));
    const diff = reportedLineTotal.minus(expectedLineTotal);
    const unitCost = calculateUnitCost(cost, l.unitsPerCase);
    return {
      lineNo: l.lineNo,
      expectedLineTotal: formatMoney(expectedLineTotal),
      reportedLineTotal: formatMoney(reportedLineTotal),
      lineTotalMatches: diff.isZero(),
      difference: formatMoney(diff),
      unitCost: unitCost.toFixed(4),
    };
  });

  const sumLines = extracted.lines.reduce(
    (acc, l) => acc.plus(toDecimal(l.lineTotal)),
    new Decimal(0)
  );
  const fees = toDecimal(extracted.fees);
  const discounts = toDecimal(extracted.discounts);
  const reportedTotal = toDecimal(extracted.invoiceTotal);
  const expectedTotal = roundMoney(sumLines.plus(fees).minus(discounts));
  const totalDiff = reportedTotal.minus(expectedTotal);

  return {
    lineChecks,
    expectedInvoiceTotal: formatMoney(expectedTotal),
    reportedInvoiceTotal: formatMoney(reportedTotal),
    invoiceTotalMatches: totalDiff.isZero(),
    invoiceTotalDifference: formatMoney(totalDiff),
  };
}

export async function processUploadedInvoice(
  prisma: PrismaClient,
  originalFilename: string,
  storedFilePath: string
) {
  const extracted = await extractInvoiceWithAI(storedFilePath);
  const arithmetic = validateInvoiceArithmetic(extracted);

  const lineRecords = [];
  const lineCandidates: Record<number, ProductCandidate[]> = {};

  for (const l of extracted.lines) {
    const qty = toDecimal(l.caseQuantity);
    const cost = toDecimal(l.caseCost);
    const lineTotal = toDecimal(l.lineTotal);
    const unitCost = calculateUnitCost(cost, l.unitsPerCase);
    const match = await matchInvoiceLine(prisma, l.itemCode, l.description);
    lineCandidates[l.lineNo] = match.candidates;

    const sellingPrice = match.best ? toDecimal(match.best.price) : null;
    const marginPercent = sellingPrice ? calculateMarginPercent(sellingPrice, unitCost) : null;

    lineRecords.push({
      lineNo: l.lineNo,
      extractedItemCode: l.itemCode ?? null,
      extractedDescription: l.description,
      caseQuantity: qty,
      unitsPerCase: l.unitsPerCase,
      caseCost: cost,
      lineTotal,
      unitCost,
      matchedItemCode: match.best?.itemCode ?? null,
      matchedVariant: match.best?.variant ?? null,
      matchConfidence: match.best ? new Decimal(match.best.confidence) : null,
      matchStatus: match.matchStatus,
      sellingPrice,
      marginPercent,
    });
  }

  const invoice = await prisma.invoice.create({
    data: {
      supplierName: extracted.supplierName,
      invoiceNumber: extracted.invoiceNumber,
      invoiceDate: parseBusinessDate(extracted.invoiceDate),
      fees: toDecimal(extracted.fees),
      discounts: toDecimal(extracted.discounts),
      invoiceTotal: toDecimal(extracted.invoiceTotal),
      status: 'DRAFT',
      originalFilename,
      storedFilePath,
      aiExtraction: { extracted, arithmetic, lineCandidates } as unknown as Prisma.InputJsonValue,
      lines: { create: lineRecords },
    },
    include: { lines: { orderBy: { lineNo: 'asc' } } },
  });

  return { invoice, arithmetic, lineCandidates };
}
