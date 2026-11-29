import { Decimal } from 'decimal.js';
import {
  CanonicalEodSummary,
  CanonicalGiftCardLine,
  CanonicalHubFile,
  CanonicalItemLine,
  CanonicalShiftSummary,
  CanonicalTax,
  CanonicalTender,
  CanonicalTlogBatch,
  CanonicalTransaction,
  TenderType,
  TransactionStatus,
  TransactionType,
} from '../canonical/types.js';
import { fromMinor, normalizeDeptCode, toDecimal } from '../lib/money.js';
import { parseBusinessDate, parseHubTimestamp } from '../lib/dates.js';

function reqStr(obj: Record<string, unknown>, key: string, ctx: string): string {
  const val = obj[key];
  if (typeof val !== 'string' || val.trim() === '') {
    throw new Error(`Missing or invalid string "${key}" in ${ctx}`);
  }
  return val.trim();
}

function reqInt(obj: Record<string, unknown>, key: string, ctx: string): number {
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isInteger(val)) {
    throw new Error(`Missing or invalid integer "${key}" in ${ctx}`);
  }
  return val;
}

function optStr(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key];
  if (val === undefined || val === null) return undefined;
  const s = String(val).trim();
  return s === '' ? undefined : s;
}

export function parseJsonV3(content: string): CanonicalHubFile {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(content) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`JSON parse error: ${(err as Error).message}`);
  }

  if (!raw || typeof raw !== 'object') {
    throw new Error('JSON root must be an object');
  }

  const schema = reqStr(raw, 'schema', 'JSON root');
  if (schema === 'tlog/3.0') {
    return parseTlogV3(raw, schema);
  }
  if (schema === 'shift/3.0') {
    return parseShiftV3(raw, schema);
  }
  if (schema === 'endofday/3.0') {
    return parseEodV3(raw, schema);
  }

  throw new Error(`Unsupported JSON schema "${schema}"`);
}

function parseTlogV3(raw: Record<string, unknown>, schema: string): CanonicalTlogBatch {
  const storeId = reqStr(raw, 'store', 'tlog/3.0');
  const businessDate = parseBusinessDate(reqStr(raw, 'businessDay', 'tlog/3.0'));
  const batch = raw.batch as Record<string, unknown> | undefined;
  if (!batch) throw new Error('Missing "batch" object in tlog/3.0');

  const batchSeq = reqInt(batch, 'seq', 'tlog/3.0.batch');
  const createdAt = parseHubTimestamp(reqStr(batch, 'createdAt', 'tlog/3.0.batch'));
  const recordCount = reqInt(batch, 'records', 'tlog/3.0.batch');

  const rawTxs = raw.transactions;
  if (!Array.isArray(rawTxs)) {
    throw new Error('Missing "transactions" array in tlog/3.0');
  }

  const transactions: CanonicalTransaction[] = rawTxs.map((txObj) => {
    const tx = txObj as Record<string, unknown>;
    const seq = reqInt(tx, 'sequenceNo', 'tlog/3.0.tx');
    const kind = reqStr(tx, 'kind', `tx(${seq})`).toUpperCase() as TransactionType;
    if (!['SALE', 'REFUND', 'NO_SALE', 'CASH_DROP'].includes(kind)) {
      throw new Error(`Invalid transaction kind "${kind}" on seq=${seq}`);
    }
    const state = reqStr(tx, 'state', `tx(${seq})`).toUpperCase() as TransactionStatus;
    if (!['COMPLETED', 'CANCELLED'].includes(state)) {
      throw new Error(`Invalid transaction state "${state}" on seq=${seq}`);
    }

    const deviceId = reqStr(tx, 'terminal', `tx(${seq})`);
    const staffId = reqStr(tx, 'operator', `tx(${seq})`);
    const shiftNo = reqInt(tx, 'shiftNo', `tx(${seq})`);
    const startTime = parseHubTimestamp(reqStr(tx, 'startedAt', `tx(${seq})`));
    const endTime = parseHubTimestamp(reqStr(tx, 'endedAt', `tx(${seq})`));
    const originalSeq = typeof tx.refundOf === 'number' ? tx.refundOf : undefined;

    const itemLines: CanonicalItemLine[] = [];
    const giftCardLines: CanonicalGiftCardLine[] = [];

    if (Array.isArray(tx.lines)) {
      for (const lineObj of tx.lines) {
        const l = lineObj as Record<string, unknown>;
        const lineNo = reqInt(l, 'lineNo', `tx(${seq}).line`);
        const lineType = reqStr(l, 'lineType', `tx(${seq}).line(${lineNo})`).toLowerCase();

        if (lineType === 'item') {
          itemLines.push({
            lineNo,
            lineType: 'ITEM',
            itemCode: optStr(l, 'sku') ?? null,
            variant: optStr(l, 'variant') ?? null,
            description: reqStr(l, 'text', `tx(${seq}).line(${lineNo})`),
            departmentCode: normalizeDeptCode(optStr(l, 'department')),
            quantity: toDecimal(reqStr(l, 'quantity', `tx(${seq}).line(${lineNo})`)),
            unitPrice: fromMinor(reqInt(l, 'unitPriceMinor', `tx(${seq}).line(${lineNo})`)),
            amount: fromMinor(reqInt(l, 'extendedMinor', `tx(${seq}).line(${lineNo})`)),
            taxGroup: optStr(l, 'taxCode') ?? null,
            voided: Boolean(l.voided),
          });
        } else if (lineType === 'giftcard') {
          const action = reqStr(l, 'action', `tx(${seq}).giftcard(${lineNo})`).toUpperCase();
          if (action !== 'LOAD') {
            throw new Error(`Unsupported giftcard action "${action}" on seq=${seq}`);
          }
          giftCardLines.push({
            lineNo,
            action: 'LOAD',
            cardLastFour: reqStr(l, 'cardSuffix', `tx(${seq}).giftcard(${lineNo})`),
            amount: fromMinor(reqInt(l, 'amountMinor', `tx(${seq}).giftcard(${lineNo})`)),
          });
        } else {
          throw new Error(`Unknown lineType "${lineType}" on seq=${seq}`);
        }
      }
    }

    const taxes: CanonicalTax[] = Array.isArray(tx.taxes)
      ? tx.taxes.map((tObj) => {
          const t = tObj as Record<string, unknown>;
          return {
            taxGroup: reqStr(t, 'code', `tx(${seq}).tax`),
            taxable: fromMinor(reqInt(t, 'taxableMinor', `tx(${seq}).tax`)),
            taxAmount: fromMinor(reqInt(t, 'taxMinor', `tx(${seq}).tax`)),
          };
        })
      : [];

    const tenders: CanonicalTender[] = Array.isArray(tx.payments)
      ? tx.payments.map((pObj) => {
          const p = pObj as Record<string, unknown>;
          const tenderType = reqStr(p, 'method', `tx(${seq}).payment`).toUpperCase() as TenderType;
          const amount = fromMinor(reqInt(p, 'amountMinor', `tx(${seq}).payment`));
          return {
            tenderType,
            amount,
            tendered:
              typeof p.tenderedMinor === 'number' ? fromMinor(p.tenderedMinor) : undefined,
            change: typeof p.changeMinor === 'number' ? fromMinor(p.changeMinor) : undefined,
            cardType: optStr(p, 'network'),
            lastFour: optStr(p, 'panSuffix'),
            authCode: optStr(p, 'approval'),
            wallet: optStr(p, 'wallet'),
            accountId: optStr(p, 'accountId'),
            cardSuffix: optStr(p, 'cardSuffix'),
          };
        })
      : [];

    let cashDrop: CanonicalTransaction['cashDrop'];
    if (tx.drop && typeof tx.drop === 'object') {
      const d = tx.drop as Record<string, unknown>;
      cashDrop = {
        envelopeNo: reqStr(d, 'envelopeNo', `tx(${seq}).drop`),
        amount: fromMinor(reqInt(d, 'amountMinor', `tx(${seq}).drop`)),
        status: d.cancelled === true ? 'CANCELLED' : 'OK',
      };
    }

    let netAmount = new Decimal(0);
    let taxAmount = new Decimal(0);
    let giftCardLoads = new Decimal(0);
    let grandTotal = new Decimal(0);

    if (tx.totals && typeof tx.totals === 'object') {
      const tot = tx.totals as Record<string, unknown>;
      netAmount = fromMinor(reqInt(tot, 'netMinor', `tx(${seq}).totals`));
      taxAmount = fromMinor(reqInt(tot, 'taxMinor', `tx(${seq}).totals`));
      giftCardLoads = fromMinor(reqInt(tot, 'giftCardLoadsMinor', `tx(${seq}).totals`));
      grandTotal = fromMinor(reqInt(tot, 'grandMinor', `tx(${seq}).totals`));
    }

    return {
      seq,
      type: kind,
      status: state,
      deviceId,
      staffId,
      shiftNo,
      startTime,
      endTime,
      originalSeq,
      itemLines,
      giftCardLines,
      taxes,
      tenders,
      cashDrop,
      netAmount,
      taxAmount,
      giftCardLoads,
      grandTotal,
    };
  });

  return {
    kind: 'TLOG',
    formatVersion: schema,
    storeId,
    businessDate,
    batchSeq,
    createdAt,
    recordCount,
    transactions,
  };
}

function parseV3Payments(payments: unknown): CanonicalShiftSummary['tenders'] {
  if (!Array.isArray(payments)) return [];
  return payments.map((pObj) => {
    const p = pObj as Record<string, unknown>;
    return {
      type: reqStr(p, 'method', 'v3.payment').toUpperCase(),
      count: reqInt(p, 'count', 'v3.payment'),
      amount: fromMinor(reqInt(p, 'amountMinor', 'v3.payment')).toFixed(2),
    };
  });
}

function parseV3AccountCharges(charges: unknown): CanonicalShiftSummary['accountCharges'] {
  if (!Array.isArray(charges)) return [];
  return charges.map((cObj) => {
    const c = cObj as Record<string, unknown>;
    return {
      accountId: reqStr(c, 'accountId', 'v3.accountCharge'),
      seq: reqInt(c, 'sequenceNo', 'v3.accountCharge'),
      amount: fromMinor(reqInt(c, 'amountMinor', 'v3.accountCharge')).toFixed(2),
    };
  });
}

function parseShiftV3(raw: Record<string, unknown>, schema: string): CanonicalShiftSummary {
  const storeId = reqStr(raw, 'store', 'shift/3.0');
  const businessDate = parseBusinessDate(reqStr(raw, 'businessDay', 'shift/3.0'));
  const shiftNo = reqInt(raw, 'shiftNo', 'shift/3.0');
  const closedAt = parseHubTimestamp(reqStr(raw, 'closedAt', 'shift/3.0'));

  const cash = (raw.cash ?? {}) as Record<string, unknown>;
  const gc = (raw.giftCards ?? {}) as Record<string, unknown>;
  const cd = (raw.cashDrops ?? {}) as Record<string, unknown>;
  const exc = (raw.exceptions ?? {}) as Record<string, unknown>;

  return {
    kind: 'SHIFT',
    formatVersion: schema,
    storeId,
    businessDate,
    shiftNo,
    closedAt,
    openingFloat: fromMinor(reqInt(cash, 'openingFloatMinor', 'shift/3.0.cash')),
    countedCash: fromMinor(reqInt(cash, 'countedMinor', 'shift/3.0.cash')),
    tenders: parseV3Payments(raw.payments),
    giftCards: {
      loadCount: reqInt(gc, 'loads', 'shift/3.0.giftCards'),
      loadAmount: fromMinor(reqInt(gc, 'loadAmountMinor', 'shift/3.0.giftCards')).toFixed(2),
    },
    cashDrops: {
      count: reqInt(cd, 'count', 'shift/3.0.cashDrops'),
      amount: fromMinor(reqInt(cd, 'amountMinor', 'shift/3.0.cashDrops')).toFixed(2),
      cancelledCount: reqInt(cd, 'cancelled', 'shift/3.0.cashDrops'),
    },
    exceptions: {
      lineVoids: reqInt(exc, 'lineVoids', 'shift/3.0.exceptions'),
      lineVoidAmount: fromMinor(reqInt(exc, 'lineVoidAmountMinor', 'shift/3.0.exceptions')).toFixed(2),
      cancelledTransactions: reqInt(exc, 'cancelledTransactions', 'shift/3.0.exceptions'),
      cancelledAmount: fromMinor(
        reqInt(exc, 'cancelledAmountMinor', 'shift/3.0.exceptions')
      ).toFixed(2),
      refunds: reqInt(exc, 'refunds', 'shift/3.0.exceptions'),
      refundAmount: fromMinor(reqInt(exc, 'refundAmountMinor', 'shift/3.0.exceptions')).toFixed(2),
      noSales: reqInt(exc, 'noSales', 'shift/3.0.exceptions'),
    },
    accountCharges: parseV3AccountCharges(raw.accountCharges),
  };
}

function parseEodV3(raw: Record<string, unknown>, schema: string): CanonicalEodSummary {
  const storeId = reqStr(raw, 'store', 'endofday/3.0');
  const businessDate = parseBusinessDate(reqStr(raw, 'businessDay', 'endofday/3.0'));
  const closedAt = parseHubTimestamp(reqStr(raw, 'closedAt', 'endofday/3.0'));

  const totals = (raw.totals ?? {}) as Record<string, unknown>;
  const gc = (raw.giftCards ?? {}) as Record<string, unknown>;
  const cd = (raw.cashDrops ?? {}) as Record<string, unknown>;
  const exc = (raw.exceptions ?? {}) as Record<string, unknown>;

  const departments = Array.isArray(raw.departments)
    ? raw.departments.map((dObj) => {
        const d = dObj as Record<string, unknown>;
        return {
          code: normalizeDeptCode(reqStr(d, 'department', 'endofday/3.0.dept')) ?? '',
          name: reqStr(d, 'name', 'endofday/3.0.dept'),
          quantity: toDecimal(reqStr(d, 'quantity', 'endofday/3.0.dept')).toString(),
          amount: fromMinor(reqInt(d, 'amountMinor', 'endofday/3.0.dept')).toFixed(2),
        };
      })
    : [];

  const taxes = Array.isArray(raw.taxes)
    ? raw.taxes.map((tObj) => {
        const t = tObj as Record<string, unknown>;
        return {
          group: reqStr(t, 'code', 'endofday/3.0.tax'),
          taxable: fromMinor(reqInt(t, 'taxableMinor', 'endofday/3.0.tax')).toFixed(2),
          amount: fromMinor(reqInt(t, 'taxMinor', 'endofday/3.0.tax')).toFixed(2),
        };
      })
    : [];

  return {
    kind: 'EOD',
    formatVersion: schema,
    storeId,
    businessDate,
    closedAt,
    reportedTransactions: reqInt(totals, 'transactions', 'endofday/3.0.totals'),
    reportedNetSales: fromMinor(reqInt(totals, 'netMinor', 'endofday/3.0.totals')),
    reportedTax: fromMinor(reqInt(totals, 'taxMinor', 'endofday/3.0.totals')),
    reportedGiftCardLoads: fromMinor(reqInt(totals, 'giftCardLoadsMinor', 'endofday/3.0.totals')),
    reportedGrandTotal: fromMinor(reqInt(totals, 'grandMinor', 'endofday/3.0.totals')),
    departments,
    taxes,
    tenders: parseV3Payments(raw.payments),
    giftCards: {
      loadCount: reqInt(gc, 'loads', 'endofday/3.0.giftCards'),
      loadAmount: fromMinor(reqInt(gc, 'loadAmountMinor', 'endofday/3.0.giftCards')).toFixed(2),
    },
    cashDrops: {
      count: reqInt(cd, 'count', 'endofday/3.0.cashDrops'),
      amount: fromMinor(reqInt(cd, 'amountMinor', 'endofday/3.0.cashDrops')).toFixed(2),
      cancelledCount: reqInt(cd, 'cancelled', 'endofday/3.0.cashDrops'),
    },
    exceptions: {
      lineVoids: reqInt(exc, 'lineVoids', 'endofday/3.0.exceptions'),
      lineVoidAmount: fromMinor(
        reqInt(exc, 'lineVoidAmountMinor', 'endofday/3.0.exceptions')
      ).toFixed(2),
      cancelledTransactions: reqInt(exc, 'cancelledTransactions', 'endofday/3.0.exceptions'),
      cancelledAmount: fromMinor(
        reqInt(exc, 'cancelledAmountMinor', 'endofday/3.0.exceptions')
      ).toFixed(2),
      refunds: reqInt(exc, 'refunds', 'endofday/3.0.exceptions'),
      refundAmount: fromMinor(
        reqInt(exc, 'refundAmountMinor', 'endofday/3.0.exceptions')
      ).toFixed(2),
      noSales: reqInt(exc, 'noSales', 'endofday/3.0.exceptions'),
    },
    accountCharges: parseV3AccountCharges(raw.accountCharges),
  };
}
