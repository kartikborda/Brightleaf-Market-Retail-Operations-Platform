import { XMLParser } from 'fast-xml-parser';
import { Decimal } from 'decimal.js';
import {
  CanonicalChangeAck,
  CanonicalChangeRej,
  CanonicalEodSummary,
  CanonicalHubFile,
  CanonicalItemLine,
  CanonicalGiftCardLine,
  CanonicalPriceList,
  CanonicalShiftSummary,
  CanonicalSummaryAccountCharge,
  CanonicalSummaryDepartment,
  CanonicalSummaryTax,
  CanonicalSummaryTender,
  CanonicalTax,
  CanonicalTender,
  CanonicalTlogBatch,
  CanonicalTransaction,
  TenderType,
  TransactionStatus,
  TransactionType,
} from '../canonical/types.js';
import { normalizeDeptCode, toDecimal } from '../lib/money.js';
import { parseBusinessDate, parseHubTimestamp } from '../lib/dates.js';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseAttributeValue: false,
  trimValues: true,
  isArray: (name) =>
    [
      'Transaction',
      'ItemLine',
      'GiftCardLine',
      'Tax',
      'Tender',
      'Department',
      'Charge',
      'TaxGroup',
      'Item',
      'ItemResult',
    ].includes(name),
});

function reqAttr(node: Record<string, unknown>, attr: string, context: string): string {
  const val = node[`@_${attr}`];
  if (val === undefined || val === null || String(val).trim() === '') {
    throw new Error(`Missing required attribute "${attr}" on ${context}`);
  }
  return String(val).trim();
}

function optAttr(node: Record<string, unknown>, attr: string): string | undefined {
  const val = node[`@_${attr}`];
  if (val === undefined || val === null) return undefined;
  const s = String(val).trim();
  return s === '' ? undefined : s;
}

function reqInt(node: Record<string, unknown>, attr: string, context: string): number {
  const raw = reqAttr(node, attr, context);
  const n = Number(raw);
  if (!Number.isInteger(n)) {
    throw new Error(`Expected integer for "${attr}" on ${context}, got "${raw}"`);
  }
  return n;
}

function asArray<T>(val: T | T[] | undefined): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

export function parseXmlV2(content: string): CanonicalHubFile {
  if (!content || !content.trim().startsWith('<')) {
    throw new Error('Content is not valid XML');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(content) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`XML parse error: ${(err as Error).message}`);
  }

  if (parsed.TransactionLog) {
    return parseTlogXml(parsed.TransactionLog as Record<string, unknown>);
  }
  if (parsed.ShiftClose) {
    return parseShiftXml(parsed.ShiftClose as Record<string, unknown>);
  }
  if (parsed.EndOfDay) {
    return parseEodXml(parsed.EndOfDay as Record<string, unknown>);
  }
  if (parsed.PriceList) {
    return parsePriceListXml(parsed.PriceList as Record<string, unknown>);
  }
  if (parsed.ChangeAck) {
    return parseChangeAckXml(parsed.ChangeAck as Record<string, unknown>);
  }
  if (parsed.ChangeReject) {
    return parseChangeRejXml(parsed.ChangeReject as Record<string, unknown>);
  }

  throw new Error('Unrecognized XML root element');
}

function parseTlogXml(root: Record<string, unknown>): CanonicalTlogBatch {
  const formatVersion = reqAttr(root, 'formatVersion', 'TransactionLog');
  const storeId = reqAttr(root, 'storeId', 'TransactionLog');
  const businessDate = parseBusinessDate(reqAttr(root, 'businessDate', 'TransactionLog'));
  const batchSeq = reqInt(root, 'batchSeq', 'TransactionLog');
  const createdAt = parseHubTimestamp(reqAttr(root, 'created', 'TransactionLog'));
  const recordCount = reqInt(root, 'recordCount', 'TransactionLog');

  const rawTxs = asArray<Record<string, unknown>>(root.Transaction as Record<string, unknown>[]);
  const transactions: CanonicalTransaction[] = rawTxs.map((tx) => {
    const seq = reqInt(tx, 'seq', 'Transaction');
    const type = reqAttr(tx, 'type', `Transaction(${seq})`).toUpperCase() as TransactionType;
    if (!['SALE', 'REFUND', 'NO_SALE', 'CASH_DROP'].includes(type)) {
      throw new Error(`Invalid transaction type "${type}" on seq=${seq}`);
    }
    const status = reqAttr(tx, 'status', `Transaction(${seq})`).toUpperCase() as TransactionStatus;
    if (!['COMPLETED', 'CANCELLED'].includes(status)) {
      throw new Error(`Invalid transaction status "${status}" on seq=${seq}`);
    }
    const deviceId = reqAttr(tx, 'device', `Transaction(${seq})`);
    const staffId = reqAttr(tx, 'staff', `Transaction(${seq})`);
    const shiftNo = reqInt(tx, 'shift', `Transaction(${seq})`);
    const startTime = parseHubTimestamp(reqAttr(tx, 'start', `Transaction(${seq})`));
    const endTime = parseHubTimestamp(reqAttr(tx, 'end', `Transaction(${seq})`));
    const origStr = optAttr(tx, 'originalSeq');
    const originalSeq = origStr !== undefined ? Number(origStr) : undefined;

    const itemLines: CanonicalItemLine[] = asArray<Record<string, unknown>>(
      tx.ItemLine as Record<string, unknown>[]
    ).map((line) => {
      const lineNo = reqInt(line, 'line', `ItemLine(seq=${seq})`);
      const itemCode = optAttr(line, 'itemCode') ?? null;
      const variant = optAttr(line, 'variant') ?? null;
      const description = reqAttr(line, 'desc', `ItemLine(seq=${seq},line=${lineNo})`);
      const departmentCode = normalizeDeptCode(optAttr(line, 'dept'));
      const quantity = toDecimal(reqAttr(line, 'qty', `ItemLine(seq=${seq},line=${lineNo})`));
      const unitPrice = toDecimal(reqAttr(line, 'unitPrice', `ItemLine(seq=${seq},line=${lineNo})`));
      const amount = toDecimal(reqAttr(line, 'amount', `ItemLine(seq=${seq},line=${lineNo})`));
      const taxGroup = optAttr(line, 'taxGroup') ?? null;
      const lineStatus = optAttr(line, 'status');
      const voided = lineStatus?.toUpperCase() === 'VOID';

      return {
        lineNo,
        lineType: 'ITEM',
        itemCode,
        variant,
        description,
        departmentCode,
        quantity,
        unitPrice,
        amount,
        taxGroup,
        voided,
      };
    });

    const giftCardLines: CanonicalGiftCardLine[] = asArray<Record<string, unknown>>(
      tx.GiftCardLine as Record<string, unknown>[]
    ).map((gc) => {
      const lineNo = reqInt(gc, 'line', `GiftCardLine(seq=${seq})`);
      const action = reqAttr(gc, 'action', `GiftCardLine(seq=${seq})`).toUpperCase();
      if (action !== 'LOAD') {
        throw new Error(`Unsupported GiftCardLine action "${action}" on seq=${seq}`);
      }
      const cardLastFour = reqAttr(gc, 'cardLast4', `GiftCardLine(seq=${seq})`);
      const amount = toDecimal(reqAttr(gc, 'amount', `GiftCardLine(seq=${seq})`));
      return { lineNo, action: 'LOAD', cardLastFour, amount };
    });

    const taxes: CanonicalTax[] = asArray<Record<string, unknown>>(
      tx.Tax as Record<string, unknown>[]
    ).map((t) => ({
      taxGroup: reqAttr(t, 'group', `Tax(seq=${seq})`),
      taxable: toDecimal(reqAttr(t, 'taxable', `Tax(seq=${seq})`)),
      taxAmount: toDecimal(reqAttr(t, 'amount', `Tax(seq=${seq})`)),
    }));

    const tenders: CanonicalTender[] = asArray<Record<string, unknown>>(
      tx.Tender as Record<string, unknown>[]
    ).map((td) => {
      const tenderType = reqAttr(td, 'type', `Tender(seq=${seq})`).toUpperCase() as TenderType;
      const amount = toDecimal(reqAttr(td, 'amount', `Tender(seq=${seq})`));
      const tenderedStr = optAttr(td, 'tendered');
      const changeStr = optAttr(td, 'change');
      return {
        tenderType,
        amount,
        tendered: tenderedStr !== undefined ? toDecimal(tenderedStr) : undefined,
        change: changeStr !== undefined ? toDecimal(changeStr) : undefined,
        cardType: optAttr(td, 'cardType'),
        lastFour: optAttr(td, 'last4'),
        authCode: optAttr(td, 'auth'),
        wallet: optAttr(td, 'wallet'),
        accountId: optAttr(td, 'account'),
        cardSuffix: optAttr(td, 'cardLast4'),
      };
    });

    let cashDrop: CanonicalTransaction['cashDrop'];
    if (tx.CashDrop) {
      const cd = tx.CashDrop as Record<string, unknown>;
      const cdStatus = reqAttr(cd, 'status', `CashDrop(seq=${seq})`).toUpperCase();
      cashDrop = {
        envelopeNo: reqAttr(cd, 'envelope', `CashDrop(seq=${seq})`),
        amount: toDecimal(reqAttr(cd, 'amount', `CashDrop(seq=${seq})`)),
        status: cdStatus === 'CANCELLED' ? 'CANCELLED' : 'OK',
      };
    }

    let netAmount = new Decimal(0);
    let taxAmount = new Decimal(0);
    let giftCardLoads = new Decimal(0);
    let grandTotal = new Decimal(0);

    if (tx.Total) {
      const tot = tx.Total as Record<string, unknown>;
      netAmount = toDecimal(reqAttr(tot, 'net', `Total(seq=${seq})`));
      taxAmount = toDecimal(reqAttr(tot, 'tax', `Total(seq=${seq})`));
      giftCardLoads = toDecimal(reqAttr(tot, 'giftCardLoads', `Total(seq=${seq})`));
      grandTotal = toDecimal(reqAttr(tot, 'total', `Total(seq=${seq})`));
    }

    return {
      seq,
      type,
      status,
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
    formatVersion,
    storeId,
    businessDate,
    batchSeq,
    createdAt,
    recordCount,
    transactions,
  };
}

function parseSummaryTenders(container: Record<string, unknown> | undefined): CanonicalSummaryTender[] {
  if (!container) return [];
  return asArray<Record<string, unknown>>(container.Tender as Record<string, unknown>[]).map((t) => ({
    type: reqAttr(t, 'type', 'Summary Tender').toUpperCase(),
    count: reqInt(t, 'count', 'Summary Tender'),
    amount: toDecimal(reqAttr(t, 'amount', 'Summary Tender')).toFixed(2),
  }));
}

function parseSummaryAccountCharges(
  container: Record<string, unknown> | undefined
): CanonicalSummaryAccountCharge[] {
  if (!container) return [];
  return asArray<Record<string, unknown>>(container.Charge as Record<string, unknown>[]).map((c) => ({
    accountId: reqAttr(c, 'account', 'Summary Charge'),
    seq: reqInt(c, 'seq', 'Summary Charge'),
    amount: toDecimal(reqAttr(c, 'amount', 'Summary Charge')).toFixed(2),
  }));
}

function parseShiftXml(root: Record<string, unknown>): CanonicalShiftSummary {
  const formatVersion = reqAttr(root, 'formatVersion', 'ShiftClose');
  const storeId = reqAttr(root, 'storeId', 'ShiftClose');
  const businessDate = parseBusinessDate(reqAttr(root, 'businessDate', 'ShiftClose'));
  const shiftNo = reqInt(root, 'shiftNo', 'ShiftClose');
  const closedAt = parseHubTimestamp(reqAttr(root, 'closed', 'ShiftClose'));

  const cash = (root.Cash ?? {}) as Record<string, unknown>;
  const openingFloat = toDecimal(reqAttr(cash, 'openingFloat', 'ShiftClose.Cash'));
  const countedCash = toDecimal(reqAttr(cash, 'countedCash', 'ShiftClose.Cash'));

  const gc = (root.GiftCards ?? {}) as Record<string, unknown>;
  const cd = (root.CashDrops ?? {}) as Record<string, unknown>;
  const exc = (root.Exceptions ?? {}) as Record<string, unknown>;

  return {
    kind: 'SHIFT',
    formatVersion,
    storeId,
    businessDate,
    shiftNo,
    closedAt,
    openingFloat,
    countedCash,
    tenders: parseSummaryTenders(root.Tenders as Record<string, unknown> | undefined),
    giftCards: {
      loadCount: reqInt(gc, 'loadCount', 'ShiftClose.GiftCards'),
      loadAmount: toDecimal(reqAttr(gc, 'loadAmount', 'ShiftClose.GiftCards')).toFixed(2),
    },
    cashDrops: {
      count: reqInt(cd, 'count', 'ShiftClose.CashDrops'),
      amount: toDecimal(reqAttr(cd, 'amount', 'ShiftClose.CashDrops')).toFixed(2),
      cancelledCount: reqInt(cd, 'cancelledCount', 'ShiftClose.CashDrops'),
    },
    exceptions: {
      lineVoids: reqInt(exc, 'lineVoids', 'ShiftClose.Exceptions'),
      lineVoidAmount: toDecimal(reqAttr(exc, 'lineVoidAmount', 'ShiftClose.Exceptions')).toFixed(2),
      cancelledTransactions: reqInt(exc, 'cancelledTransactions', 'ShiftClose.Exceptions'),
      cancelledAmount: toDecimal(reqAttr(exc, 'cancelledAmount', 'ShiftClose.Exceptions')).toFixed(2),
      refunds: reqInt(exc, 'refunds', 'ShiftClose.Exceptions'),
      refundAmount: toDecimal(reqAttr(exc, 'refundAmount', 'ShiftClose.Exceptions')).toFixed(2),
      noSales: reqInt(exc, 'noSales', 'ShiftClose.Exceptions'),
    },
    accountCharges: parseSummaryAccountCharges(
      root.AccountCharges as Record<string, unknown> | undefined
    ),
  };
}

function parseEodXml(root: Record<string, unknown>): CanonicalEodSummary {
  const formatVersion = reqAttr(root, 'formatVersion', 'EndOfDay');
  const storeId = reqAttr(root, 'storeId', 'EndOfDay');
  const businessDate = parseBusinessDate(reqAttr(root, 'businessDate', 'EndOfDay'));
  const closedAt = parseHubTimestamp(reqAttr(root, 'closed', 'EndOfDay'));

  const totals = (root.Totals ?? {}) as Record<string, unknown>;
  const deptsContainer = (root.Departments ?? {}) as Record<string, unknown>;
  const taxesContainer = (root.Taxes ?? {}) as Record<string, unknown>;
  const gc = (root.GiftCards ?? {}) as Record<string, unknown>;
  const cd = (root.CashDrops ?? {}) as Record<string, unknown>;
  const exc = (root.Exceptions ?? {}) as Record<string, unknown>;

  const departments: CanonicalSummaryDepartment[] = asArray<Record<string, unknown>>(
    deptsContainer.Department as Record<string, unknown>[]
  ).map((d) => ({
    code: normalizeDeptCode(reqAttr(d, 'code', 'EndOfDay.Department')) ?? '',
    name: reqAttr(d, 'name', 'EndOfDay.Department'),
    quantity: toDecimal(reqAttr(d, 'qty', 'EndOfDay.Department')).toString(),
    amount: toDecimal(reqAttr(d, 'amount', 'EndOfDay.Department')).toFixed(2),
  }));

  const taxes: CanonicalSummaryTax[] = asArray<Record<string, unknown>>(
    taxesContainer.Tax as Record<string, unknown>[]
  ).map((t) => ({
    group: reqAttr(t, 'group', 'EndOfDay.Tax'),
    taxable: toDecimal(reqAttr(t, 'taxable', 'EndOfDay.Tax')).toFixed(2),
    amount: toDecimal(reqAttr(t, 'amount', 'EndOfDay.Tax')).toFixed(2),
  }));

  return {
    kind: 'EOD',
    formatVersion,
    storeId,
    businessDate,
    closedAt,
    reportedTransactions: reqInt(totals, 'transactions', 'EndOfDay.Totals'),
    reportedNetSales: toDecimal(reqAttr(totals, 'netSales', 'EndOfDay.Totals')),
    reportedTax: toDecimal(reqAttr(totals, 'tax', 'EndOfDay.Totals')),
    reportedGiftCardLoads: toDecimal(reqAttr(totals, 'giftCardLoads', 'EndOfDay.Totals')),
    reportedGrandTotal: toDecimal(reqAttr(totals, 'grandTotal', 'EndOfDay.Totals')),
    departments,
    taxes,
    tenders: parseSummaryTenders(root.Tenders as Record<string, unknown> | undefined),
    giftCards: {
      loadCount: reqInt(gc, 'loadCount', 'EndOfDay.GiftCards'),
      loadAmount: toDecimal(reqAttr(gc, 'loadAmount', 'EndOfDay.GiftCards')).toFixed(2),
    },
    cashDrops: {
      count: reqInt(cd, 'count', 'EndOfDay.CashDrops'),
      amount: toDecimal(reqAttr(cd, 'amount', 'EndOfDay.CashDrops')).toFixed(2),
      cancelledCount: reqInt(cd, 'cancelledCount', 'EndOfDay.CashDrops'),
    },
    exceptions: {
      lineVoids: reqInt(exc, 'lineVoids', 'EndOfDay.Exceptions'),
      lineVoidAmount: toDecimal(reqAttr(exc, 'lineVoidAmount', 'EndOfDay.Exceptions')).toFixed(2),
      cancelledTransactions: reqInt(exc, 'cancelledTransactions', 'EndOfDay.Exceptions'),
      cancelledAmount: toDecimal(reqAttr(exc, 'cancelledAmount', 'EndOfDay.Exceptions')).toFixed(2),
      refunds: reqInt(exc, 'refunds', 'EndOfDay.Exceptions'),
      refundAmount: toDecimal(reqAttr(exc, 'refundAmount', 'EndOfDay.Exceptions')).toFixed(2),
      noSales: reqInt(exc, 'noSales', 'EndOfDay.Exceptions'),
    },
    accountCharges: parseSummaryAccountCharges(
      root.AccountCharges as Record<string, unknown> | undefined
    ),
  };
}

function parsePriceListXml(root: Record<string, unknown>): CanonicalPriceList {
  const formatVersion = reqAttr(root, 'formatVersion', 'PriceList');
  const storeId = reqAttr(root, 'storeId', 'PriceList');
  const exportedAt = parseHubTimestamp(reqAttr(root, 'exported', 'PriceList'));

  const tgContainer = (root.TaxGroups ?? {}) as Record<string, unknown>;
  const deptContainer = (root.Departments ?? {}) as Record<string, unknown>;
  const itemsContainer = (root.Items ?? {}) as Record<string, unknown>;

  const taxGroups = asArray<Record<string, unknown>>(
    tgContainer.TaxGroup as Record<string, unknown>[]
  ).map((tg) => ({
    code: reqAttr(tg, 'code', 'PriceList.TaxGroup'),
    ratePercent: toDecimal(reqAttr(tg, 'ratePercent', 'PriceList.TaxGroup')),
    description: reqAttr(tg, 'description', 'PriceList.TaxGroup'),
  }));

  const departments = asArray<Record<string, unknown>>(
    deptContainer.Department as Record<string, unknown>[]
  ).map((d) => ({
    code: normalizeDeptCode(reqAttr(d, 'code', 'PriceList.Department')) ?? '',
    name: reqAttr(d, 'name', 'PriceList.Department'),
    defaultTaxGroup: reqAttr(d, 'defaultTaxGroup', 'PriceList.Department'),
    minAge: reqInt(d, 'minAge', 'PriceList.Department'),
  }));

  const items = asArray<Record<string, unknown>>(
    itemsContainer.Item as Record<string, unknown>[]
  ).map((item) => ({
    itemCode: reqAttr(item, 'code', 'PriceList.Item'),
    variant: reqAttr(item, 'variant', 'PriceList.Item'),
    description: reqAttr(item, 'description', 'PriceList.Item'),
    departmentCode: normalizeDeptCode(reqAttr(item, 'dept', 'PriceList.Item')) ?? '',
    price: toDecimal(reqAttr(item, 'price', 'PriceList.Item')),
    taxGroup: reqAttr(item, 'taxGroup', 'PriceList.Item'),
    minAge: reqInt(item, 'minAge', 'PriceList.Item'),
    unit: reqAttr(item, 'unit', 'PriceList.Item'),
    containers: reqInt(item, 'containers', 'PriceList.Item'),
    active: reqAttr(item, 'active', 'PriceList.Item').toUpperCase() === 'Y',
  }));

  return {
    kind: 'PRICELIST',
    formatVersion,
    storeId,
    exportedAt,
    taxGroups,
    departments,
    items,
  };
}

function parseChangeAckXml(root: Record<string, unknown>): CanonicalChangeAck {
  const changeId = reqAttr(root, 'changeId', 'ChangeAck');
  const storeId = reqAttr(root, 'storeId', 'ChangeAck');
  const processedAt = parseHubTimestamp(reqAttr(root, 'processed', 'ChangeAck'));
  const result = reqAttr(root, 'result', 'ChangeAck').toUpperCase() as CanonicalChangeAck['result'];

  const items = asArray<Record<string, unknown>>(
    root.ItemResult as Record<string, unknown>[]
  ).map((ir) => ({
    code: reqAttr(ir, 'code', 'ChangeAck.ItemResult'),
    variant: optAttr(ir, 'variant') ?? '',
    action: reqAttr(ir, 'action', 'ChangeAck.ItemResult'),
    result: reqAttr(ir, 'result', 'ChangeAck.ItemResult').toUpperCase() as 'APPLIED' | 'REJECTED',
    errorCode: optAttr(ir, 'errorCode'),
    message: optAttr(ir, 'message'),
  }));

  return {
    kind: 'ACK',
    changeId,
    storeId,
    processedAt,
    result,
    items,
  };
}

function parseChangeRejXml(root: Record<string, unknown>): CanonicalChangeRej {
  return {
    kind: 'REJ',
    changeId: reqAttr(root, 'changeId', 'ChangeReject'),
    storeId: reqAttr(root, 'storeId', 'ChangeReject'),
    processedAt: parseHubTimestamp(reqAttr(root, 'processed', 'ChangeReject')),
    errorCode: reqAttr(root, 'errorCode', 'ChangeReject'),
    message: reqAttr(root, 'message', 'ChangeReject'),
  };
}
