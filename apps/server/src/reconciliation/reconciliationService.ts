import { Decimal } from 'decimal.js';
import { PrismaClient } from '@prisma/client';
import { formatMoney } from '../lib/money.js';
import { formatBusinessDate, parseBusinessDate } from '../lib/dates.js';
import {
  CanonicalSummaryDepartment,
  CanonicalSummaryTax,
  CanonicalSummaryTender,
} from '../canonical/types.js';

export type ReconStatus = 'MATCHED' | 'MISMATCH' | 'REVIEW_REQUIRED';

export interface ComparisonLine {
  key: string;
  label: string;
  category: 'TOTAL' | 'DEPARTMENT' | 'TENDER' | 'TAX' | 'GIFT_CARD' | 'INTERNAL_CONSISTENCY' | 'CASH';
  reported: string | null;
  computed: string | null;
  difference: string | null; // reported - computed
  status: ReconStatus;
  explanation?: string;
}

export interface ShiftCashComparison {
  shiftNo: number;
  hasSummary: boolean;
  openingFloat: string | null;
  cashTendersNet: string;
  completedCashDrops: string;
  cancelledCashDropsCount: number;
  expectedCash: string | null;
  countedCash: string | null;
  difference: string | null; // counted - expected
  status: ReconStatus;
  explanation?: string;
}

export interface ReconciliationResult {
  storeId: string;
  businessDate: string;
  overallStatus: ReconStatus;
  hasEodSummary: boolean;
  quarantinedFiles: Array<{ filename: string; reason: string | null }>;
  flaggedTransactionsCount: number;
  summaryTotals: ComparisonLine[];
  internalConsistency: ComparisonLine[];
  departments: ComparisonLine[];
  tenders: ComparisonLine[];
  taxes: ComparisonLine[];
  giftCards: ComparisonLine[];
  shifts: ShiftCashComparison[];
}

export async function reconcileDay(
  prisma: PrismaClient,
  storeId: string,
  dateStr: string
): Promise<ReconciliationResult> {
  const businessDate = parseBusinessDate(dateStr);

  const [transactions, eod, shiftSummaries, quarantinedFiles, departmentsMaster] =
    await Promise.all([
      prisma.transaction.findMany({
        where: { storeId, businessDate },
        include: {
          lines: true,
          tenders: true,
          taxes: true,
          giftCardActivity: true,
          cashDrop: true,
        },
        orderBy: { seq: 'asc' },
      }),
      prisma.eodSummary.findUnique({
        where: { storeId_businessDate: { storeId, businessDate } },
      }),
      prisma.shiftSummary.findMany({
        where: { storeId, businessDate },
        orderBy: { shiftNo: 'asc' },
      }),
      prisma.processedFile.findMany({
        where: { status: 'QUARANTINED' },
        select: { filename: true, quarantineReason: true },
      }),
      prisma.department.findMany(),
    ]);

  const deptNames = new Map(departmentsMaster.map((d) => [d.code, d.name]));

  // Recompute from TLOGs using exact Decimal arithmetic
  let compTxCount = 0;
  let compNetSales = new Decimal(0);
  let compTax = new Decimal(0);
  let compGiftCardLoads = new Decimal(0);
  let compGiftCardLoadCount = 0;
  let flaggedTransactionsCount = 0;

  let voidedLinesSum = new Decimal(0);
  let cancelledTxSum = new Decimal(0);

  const compDepts = new Map<string, { qty: Decimal; amount: Decimal }>();
  const compTenders = new Map<string, { count: number; amount: Decimal }>();
  const compTaxes = new Map<string, { taxable: Decimal; tax: Decimal }>();

  const shiftCashTenders = new Map<number, Decimal>();
  const shiftCompletedDrops = new Map<number, Decimal>();
  const shiftCancelledDrops = new Map<number, number>();

  for (const tx of transactions) {
    if (tx.flagged) flaggedTransactionsCount++;

    if (tx.status === 'CANCELLED') {
      for (const l of tx.lines) {
        if (!l.voided) cancelledTxSum = cancelledTxSum.plus(new Decimal(l.amount.toString()));
      }
      continue;
    }

    if (tx.type === 'CASH_DROP' && tx.cashDrop) {
      if (tx.cashDrop.status === 'OK') {
        const cur = shiftCompletedDrops.get(tx.shiftNo) ?? new Decimal(0);
        shiftCompletedDrops.set(tx.shiftNo, cur.plus(new Decimal(tx.cashDrop.amount.toString())));
      } else {
        shiftCancelledDrops.set(tx.shiftNo, (shiftCancelledDrops.get(tx.shiftNo) ?? 0) + 1);
      }
      continue;
    }

    if (tx.type !== 'SALE' && tx.type !== 'REFUND') {
      continue;
    }

    compTxCount++;

    for (const l of tx.lines) {
      const amt = new Decimal(l.amount.toString());
      if (l.voided) {
        voidedLinesSum = voidedLinesSum.plus(amt);
        continue;
      }
      compNetSales = compNetSales.plus(amt);
      const code = l.departmentCode ?? 'UNKNOWN';
      const d = compDepts.get(code) ?? { qty: new Decimal(0), amount: new Decimal(0) };
      d.qty = d.qty.plus(new Decimal(l.quantity.toString()));
      d.amount = d.amount.plus(amt);
      compDepts.set(code, d);
    }

    for (const t of tx.taxes) {
      const taxAmt = new Decimal(t.taxAmount.toString());
      const taxable = new Decimal(t.taxable.toString());
      compTax = compTax.plus(taxAmt);
      const entry = compTaxes.get(t.taxGroup) ?? {
        taxable: new Decimal(0),
        tax: new Decimal(0),
      };
      entry.taxable = entry.taxable.plus(taxable);
      entry.tax = entry.tax.plus(taxAmt);
      compTaxes.set(t.taxGroup, entry);
    }

    for (const gc of tx.giftCardActivity) {
      compGiftCardLoadCount++;
      compGiftCardLoads = compGiftCardLoads.plus(new Decimal(gc.amount.toString()));
    }

    for (const td of tx.tenders) {
      const amt = new Decimal(td.amount.toString());
      const entry = compTenders.get(td.tenderType) ?? { count: 0, amount: new Decimal(0) };
      entry.count += 1;
      entry.amount = entry.amount.plus(amt);
      compTenders.set(td.tenderType, entry);

      if (td.tenderType === 'CASH') {
        const cur = shiftCashTenders.get(tx.shiftNo) ?? new Decimal(0);
        shiftCashTenders.set(tx.shiftNo, cur.plus(amt));
      }
    }
  }

  const compGrandTotal = compNetSales.plus(compTax).plus(compGiftCardLoads);
  const storeQuarantined = quarantinedFiles.filter((q) =>
    q.filename.includes(`_${storeId}_`)
  );
  const hasMissingOrFlagged =
    !eod || storeQuarantined.length > 0 || flaggedTransactionsCount > 0;

  function buildLine(
    key: string,
    label: string,
    category: ComparisonLine['category'],
    reportedVal: Decimal | null,
    computedVal: Decimal | null,
    extraHint?: string
  ): ComparisonLine {
    if (reportedVal === null || computedVal === null) {
      return {
        key,
        label,
        category,
        reported: reportedVal ? formatMoney(reportedVal) : null,
        computed: computedVal ? formatMoney(computedVal) : null,
        difference: null,
        status: 'REVIEW_REQUIRED',
        explanation: !eod
          ? 'Missing Hub EOD summary file for this store and business date.'
          : 'Missing comparison data.',
      };
    }

    const diff = reportedVal.minus(computedVal);
    if (diff.isZero()) {
      return {
        key,
        label,
        category,
        reported: formatMoney(reportedVal),
        computed: formatMoney(computedVal),
        difference: '0.00',
        status: hasMissingOrFlagged ? 'REVIEW_REQUIRED' : 'MATCHED',
        explanation: hasMissingOrFlagged
          ? buildReviewReason(storeQuarantined.length, flaggedTransactionsCount)
          : undefined,
      };
    }

    return {
      key,
      label,
      category,
      reported: formatMoney(reportedVal),
      computed: formatMoney(computedVal),
      difference: formatMoney(diff),
      status: 'MISMATCH',
      explanation: explainDifference(
        label,
        diff,
        voidedLinesSum,
        cancelledTxSum,
        storeQuarantined.map((q) => q.filename),
        extraHint
      ),
    };
  }

  // 1. Summary Totals
  const summaryTotals: ComparisonLine[] = [
    buildLine(
      'netSales',
      'Net Sales',
      'TOTAL',
      eod ? new Decimal(eod.reportedNetSales.toString()) : null,
      compNetSales
    ),
    buildLine(
      'tax',
      'Total Tax',
      'TOTAL',
      eod ? new Decimal(eod.reportedTax.toString()) : null,
      compTax
    ),
    buildLine(
      'giftCardLoads',
      'Gift Card Loads',
      'TOTAL',
      eod ? new Decimal(eod.reportedGiftCardLoads.toString()) : null,
      compGiftCardLoads
    ),
    buildLine(
      'grandTotal',
      'Grand Total',
      'TOTAL',
      eod ? new Decimal(eod.reportedGrandTotal.toString()) : null,
      compGrandTotal
    ),
  ];

  // 2. Internal Consistency of Hub EOD Summary
  const internalConsistency: ComparisonLine[] = [];
  if (eod) {
    const repNet = new Decimal(eod.reportedNetSales.toString());
    const repTax = new Decimal(eod.reportedTax.toString());
    const repGc = new Decimal(eod.reportedGiftCardLoads.toString());
    const repGrand = new Decimal(eod.reportedGrandTotal.toString());

    const eodDepts = (eod.departments as unknown as CanonicalSummaryDepartment[]) ?? [];
    const eodTaxes = (eod.taxes as unknown as CanonicalSummaryTax[]) ?? [];
    const eodTenders = (eod.tenders as unknown as CanonicalSummaryTender[]) ?? [];

    const sumDepts = eodDepts.reduce((a, d) => a.plus(new Decimal(d.amount)), new Decimal(0));
    const sumTaxes = eodTaxes.reduce((a, t) => a.plus(new Decimal(t.amount)), new Decimal(0));
    const sumTenders = eodTenders.reduce((a, t) => a.plus(new Decimal(t.amount)), new Decimal(0));
    const partsGrand = repNet.plus(repTax).plus(repGc);

    internalConsistency.push(
      buildConsistencyLine('eod_parts_vs_grand', 'EOD Net + Tax + GC Loads vs Grand Total', repGrand, partsGrand),
      buildConsistencyLine('eod_depts_vs_net', 'EOD Sum of Departments vs Net Sales', repNet, sumDepts),
      buildConsistencyLine('eod_taxes_vs_tax', 'EOD Sum of Taxes vs Total Tax', repTax, sumTaxes),
      buildConsistencyLine('eod_tenders_vs_grand', 'EOD Sum of Tenders vs Grand Total', repGrand, sumTenders)
    );
  }

  // 3. Department Comparison
  const eodDeptMap = new Map<string, CanonicalSummaryDepartment>();
  if (eod) {
    for (const d of (eod.departments as unknown as CanonicalSummaryDepartment[]) ?? []) {
      eodDeptMap.set(d.code, d);
    }
  }
  const allDeptCodes = new Set([...compDepts.keys(), ...eodDeptMap.keys()]);
  const departments: ComparisonLine[] = Array.from(allDeptCodes)
    .sort()
    .map((code) => {
      const rep = eod ? new Decimal(eodDeptMap.get(code)?.amount ?? '0') : null;
      const comp = compDepts.get(code)?.amount ?? new Decimal(0);
      const name = eodDeptMap.get(code)?.name ?? deptNames.get(code) ?? `Dept ${code}`;
      return buildLine(`dept_${code}`, `${code} — ${name}`, 'DEPARTMENT', rep, comp);
    });

  // 4. Tender Comparison
  const eodTenderMap = new Map<string, CanonicalSummaryTender>();
  if (eod) {
    for (const t of (eod.tenders as unknown as CanonicalSummaryTender[]) ?? []) {
      eodTenderMap.set(t.type.toUpperCase(), t);
    }
  }
  const allTenderTypes = new Set([...compTenders.keys(), ...eodTenderMap.keys()]);
  const tenders: ComparisonLine[] = Array.from(allTenderTypes)
    .sort()
    .map((type) => {
      const rep = eod ? new Decimal(eodTenderMap.get(type)?.amount ?? '0') : null;
      const comp = compTenders.get(type)?.amount ?? new Decimal(0);
      return buildLine(`tender_${type}`, `Tender: ${type}`, 'TENDER', rep, comp);
    });

  // 5. Tax Comparison
  const eodTaxMap = new Map<string, CanonicalSummaryTax>();
  if (eod) {
    for (const t of (eod.taxes as unknown as CanonicalSummaryTax[]) ?? []) {
      eodTaxMap.set(t.group, t);
    }
  }
  const allTaxGroups = new Set([...compTaxes.keys(), ...eodTaxMap.keys()]);
  const taxes: ComparisonLine[] = Array.from(allTaxGroups)
    .sort()
    .map((grp) => {
      const rep = eod ? new Decimal(eodTaxMap.get(grp)?.amount ?? '0') : null;
      const comp = compTaxes.get(grp)?.tax ?? new Decimal(0);
      return buildLine(`tax_${grp}`, `Tax Group ${grp}`, 'TAX', rep, comp);
    });

  // 6. Gift Cards
  const giftCards: ComparisonLine[] = [
    buildLine(
      'gift_card_loads',
      `Gift Card Loads (TLOG count=${compGiftCardLoadCount})`,
      'GIFT_CARD',
      eod
        ? new Decimal(
            ((eod.giftCards as unknown as { loadAmount?: string })?.loadAmount ?? '0')
          )
        : null,
      compGiftCardLoads
    ),
  ];

  // 7. Shift Cash Comparison
  const shiftNums = new Set([
    ...shiftSummaries.map((s) => s.shiftNo),
    ...shiftCashTenders.keys(),
    ...shiftCompletedDrops.keys(),
  ]);

  const shifts: ShiftCashComparison[] = Array.from(shiftNums)
    .sort((a, b) => a - b)
    .map((shiftNo) => {
      const summary = shiftSummaries.find((s) => s.shiftNo === shiftNo);
      const cashTendersNet = shiftCashTenders.get(shiftNo) ?? new Decimal(0);
      const completedDrops = shiftCompletedDrops.get(shiftNo) ?? new Decimal(0);
      const cancelledDropsCount = shiftCancelledDrops.get(shiftNo) ?? 0;

      if (!summary) {
        return {
          shiftNo,
          hasSummary: false,
          openingFloat: null,
          cashTendersNet: formatMoney(cashTendersNet),
          completedCashDrops: formatMoney(completedDrops),
          cancelledCashDropsCount: cancelledDropsCount,
          expectedCash: null,
          countedCash: null,
          difference: null,
          status: 'REVIEW_REQUIRED',
          explanation: `Missing SHIFT summary for shift ${shiftNo}.`,
        };
      }

      const openingFloat = new Decimal(summary.openingFloat.toString());
      const countedCash = new Decimal(summary.countedCash.toString());
      const expectedCash = openingFloat.plus(cashTendersNet).minus(completedDrops);
      const diff = countedCash.minus(expectedCash);

      let status: ReconStatus = diff.isZero() ? 'MATCHED' : 'MISMATCH';
      let explanation: string | undefined;

      if (!diff.isZero()) {
        explanation = `Counted cash ($${formatMoney(countedCash)}) differs from expected ($${formatMoney(expectedCash)}) by $${formatMoney(diff)} (${diff.isPositive() ? 'over' : 'short'}).`;
      } else if (hasMissingOrFlagged) {
        status = 'REVIEW_REQUIRED';
        explanation = buildReviewReason(storeQuarantined.length, flaggedTransactionsCount);
      }

      return {
        shiftNo,
        hasSummary: true,
        openingFloat: formatMoney(openingFloat),
        cashTendersNet: formatMoney(cashTendersNet),
        completedCashDrops: formatMoney(completedDrops),
        cancelledCashDropsCount: cancelledDropsCount,
        expectedCash: formatMoney(expectedCash),
        countedCash: formatMoney(countedCash),
        difference: formatMoney(diff),
        status,
        explanation,
      };
    });

  // Overall status
  const allStatuses: ReconStatus[] = [
    ...summaryTotals.map((l) => l.status),
    ...internalConsistency.map((l) => l.status),
    ...departments.map((l) => l.status),
    ...tenders.map((l) => l.status),
    ...taxes.map((l) => l.status),
    ...giftCards.map((l) => l.status),
    ...shifts.map((s) => s.status),
  ];

  const overallStatus: ReconStatus = allStatuses.includes('MISMATCH')
    ? 'MISMATCH'
    : allStatuses.includes('REVIEW_REQUIRED')
      ? 'REVIEW_REQUIRED'
      : 'MATCHED';

  return {
    storeId,
    businessDate: formatBusinessDate(businessDate),
    overallStatus,
    hasEodSummary: Boolean(eod),
    quarantinedFiles: storeQuarantined.map((q) => ({
      filename: q.filename,
      reason: q.quarantineReason,
    })),
    flaggedTransactionsCount,
    summaryTotals,
    internalConsistency,
    departments,
    tenders,
    taxes,
    giftCards,
    shifts,
  };
}

function buildConsistencyLine(
  key: string,
  label: string,
  stated: Decimal,
  summedParts: Decimal
): ComparisonLine {
  const diff = stated.minus(summedParts);
  return {
    key,
    label,
    category: 'INTERNAL_CONSISTENCY',
    reported: formatMoney(stated),
    computed: formatMoney(summedParts),
    difference: formatMoney(diff),
    status: diff.isZero() ? 'MATCHED' : 'MISMATCH',
    explanation: diff.isZero()
      ? undefined
      : `Hub EOD summary is internally inconsistent by $${formatMoney(diff)} (stated $${formatMoney(stated)} vs sum of parts $${formatMoney(summedParts)}).`,
  };
}

function buildReviewReason(quarantinedCount: number, flaggedCount: number): string {
  const parts: string[] = [];
  if (quarantinedCount > 0) parts.push(`${quarantinedCount} quarantined file(s)`);
  if (flaggedCount > 0) parts.push(`${flaggedCount} flagged transaction(s)`);
  return `Totals match currently imported records, but review is required due to: ${parts.join(', ')}.`;
}

function explainDifference(
  label: string,
  diff: Decimal,
  voidedLinesSum: Decimal,
  cancelledTxSum: Decimal,
  quarantinedFilenames: string[],
  extraHint?: string
): string {
  const absDiff = diff.abs();
  if (!voidedLinesSum.isZero() && absDiff.equals(voidedLinesSum.abs())) {
    return `${label}: difference of $${formatMoney(diff)} exactly matches the sum of voided lines ($${formatMoney(voidedLinesSum)}) on this day.`;
  }
  if (!cancelledTxSum.isZero() && absDiff.equals(cancelledTxSum.abs())) {
    return `${label}: difference of $${formatMoney(diff)} exactly matches cancelled transaction line totals ($${formatMoney(cancelledTxSum)}).`;
  }
  if (quarantinedFilenames.length > 0) {
    return `${label}: Hub reported figure differs from imported TLOGs by $${formatMoney(diff)}. Quarantined file(s) (${quarantinedFilenames.join(', ')}) may contain missing transactions.`;
  }
  if (extraHint) {
    return `${label}: differs by $${formatMoney(diff)}. ${extraHint}`;
  }
  return `${label}: Hub reported value differs from recomputed TLOG total by $${formatMoney(diff)}.`;
}
