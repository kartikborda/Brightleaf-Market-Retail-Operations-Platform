import { Decimal } from 'decimal.js';
import { Prisma, PrismaClient } from '@prisma/client';
import { formatMoney, roundMoney } from '../lib/money.js';
import { formatBusinessDate, parseBusinessDate } from '../lib/dates.js';

export interface DailyDashboardData {
  storeId: string;
  businessDate: string;
  headline: {
    totalSales: string;
    counterSales: string;
    selfCheckoutSales: string;
    transactionCount: number;
    averageBasket: string | null;
    averageBasketFormula: string;
    giftCardLoads: string;
    taxTotal: string;
    grandTotal: string;
  };
  salesByHour: Array<{ hour: string; sales: string; transactions: number }>;
  tenders: Array<{ tenderType: string; count: number; amount: string }>;
  departments: Array<{ code: string; name: string; quantity: string; sales: string }>;
  watchList: Array<{
    id: number;
    seq: number;
    eventType: string;
    status: string;
    deviceId: string;
    staffId: string;
    staffName: string | null;
    time: string;
    amount: string;
    detail: string;
  }>;
  dataStatus: {
    flaggedTransactions: number;
    quarantinedFiles: number;
    hasEodSummary: boolean;
  };
}

function getPacificHour(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hr = parts.find((p) => p.type === 'hour')?.value ?? '00';
  return `${hr}:00`;
}

export async function getAvailableDates(
  prisma: PrismaClient,
  storeId?: string
): Promise<Array<{ storeId: string; businessDate: string }>> {
  const rows = await prisma.transaction.findMany({
    where: storeId ? { storeId } : undefined,
    distinct: ['storeId', 'businessDate'],
    select: { storeId: true, businessDate: true },
    orderBy: [{ businessDate: 'desc' }, { storeId: 'asc' }],
  });
  return rows.map((r) => ({
    storeId: r.storeId,
    businessDate: formatBusinessDate(r.businessDate),
  }));
}

export async function getDailyDashboard(
  prisma: PrismaClient,
  storeId: string,
  dateStr: string
): Promise<DailyDashboardData> {
  const businessDate = parseBusinessDate(dateStr);

  const [transactions, departments, staffList, quarantinedCount, eodSummary] = await Promise.all([
    prisma.transaction.findMany({
      where: { storeId, businessDate },
      include: {
        lines: true,
        tenders: true,
        giftCardActivity: true,
        cashDrop: true,
      },
      orderBy: { endTime: 'desc' },
    }),
    prisma.department.findMany(),
    prisma.staff.findMany({ where: { storeId } }),
    prisma.processedFile.count({ where: { status: 'QUARANTINED' } }),
    prisma.eodSummary.findUnique({
      where: { storeId_businessDate: { storeId, businessDate } },
      select: { id: true },
    }),
  ]);

  const deptNames = new Map(departments.map((d) => [d.code, d.name]));
  const staffNames = new Map(staffList.map((s) => [s.staffId, s.name]));

  let totalSales = new Decimal(0);
  let counterSales = new Decimal(0);
  let selfCheckoutSales = new Decimal(0);
  let transactionCount = 0;
  let giftCardLoads = new Decimal(0);
  let taxTotal = new Decimal(0);
  let flaggedTransactions = 0;

  const hourlyMap = new Map<string, { sales: Decimal; transactions: number }>();
  for (let h = 7; h <= 21; h++) {
    const label = `${String(h).padStart(2, '0')}:00`;
    hourlyMap.set(label, { sales: new Decimal(0), transactions: 0 });
  }

  const tenderMap = new Map<string, { count: number; amount: Decimal }>();
  const deptMap = new Map<string, { qty: Decimal; sales: Decimal }>();
  const watchList: DailyDashboardData['watchList'] = [];

  for (const tx of transactions) {
    if (tx.flagged) flaggedTransactions++;

    const isCompletedSaleOrRefund =
      tx.status === 'COMPLETED' && (tx.type === 'SALE' || tx.type === 'REFUND');

    if (isCompletedSaleOrRefund) {
      transactionCount++;

      // Net sales from non-voided item lines
      let txNet = new Decimal(0);
      for (const line of tx.lines) {
        if (line.voided) continue;
        const amt = new Decimal(line.amount.toString());
        const qty = new Decimal(line.quantity.toString());
        txNet = txNet.plus(amt);

        const deptCode = line.departmentCode ?? 'UNKNOWN';
        const dEntry = deptMap.get(deptCode) ?? { qty: new Decimal(0), sales: new Decimal(0) };
        dEntry.qty = dEntry.qty.plus(qty);
        dEntry.sales = dEntry.sales.plus(amt);
        deptMap.set(deptCode, dEntry);
      }

      totalSales = totalSales.plus(txNet);
      if (tx.deviceId.startsWith('R')) {
        counterSales = counterSales.plus(txNet);
      } else if (tx.deviceId.startsWith('K')) {
        selfCheckoutSales = selfCheckoutSales.plus(txNet);
      }

      taxTotal = taxTotal.plus(new Decimal(tx.taxAmount.toString()));

      for (const gc of tx.giftCardActivity) {
        giftCardLoads = giftCardLoads.plus(new Decimal(gc.amount.toString()));
      }

      const hourKey = getPacificHour(tx.endTime);
      const hEntry = hourlyMap.get(hourKey) ?? { sales: new Decimal(0), transactions: 0 };
      hEntry.sales = hEntry.sales.plus(txNet);
      hEntry.transactions += 1;
      hourlyMap.set(hourKey, hEntry);

      for (const td of tx.tenders) {
        const tEntry = tenderMap.get(td.tenderType) ?? { count: 0, amount: new Decimal(0) };
        tEntry.count += 1;
        tEntry.amount = tEntry.amount.plus(new Decimal(td.amount.toString()));
        tenderMap.set(td.tenderType, tEntry);
      }
    }

    // Watch list events (newest first since transactions are ordered by endTime desc)
    const staffName = tx.staffId === '0' ? 'Self-Checkout' : (staffNames.get(tx.staffId) ?? null);
    const voidedLines = tx.lines.filter((l) => l.voided);

    if (tx.status === 'CANCELLED') {
      const cancelledSum = tx.lines.reduce(
        (acc, l) => acc.plus(new Decimal(l.amount.toString())),
        new Decimal(0)
      );
      watchList.push({
        id: tx.id,
        seq: tx.seq,
        eventType: 'CANCELLED',
        status: tx.status,
        deviceId: tx.deviceId,
        staffId: tx.staffId,
        staffName,
        time: tx.endTime.toISOString(),
        amount: formatMoney(cancelledSum),
        detail: `${tx.lines.length} line(s) abandoned before payment`,
      });
    } else if (tx.type === 'REFUND') {
      watchList.push({
        id: tx.id,
        seq: tx.seq,
        eventType: 'REFUND',
        status: tx.status,
        deviceId: tx.deviceId,
        staffId: tx.staffId,
        staffName,
        time: tx.endTime.toISOString(),
        amount: formatMoney(new Decimal(tx.grandTotal.toString())),
        detail: tx.originalSeq ? `Refund of #${tx.originalSeq}` : 'Refund',
      });
    } else if (tx.type === 'NO_SALE') {
      watchList.push({
        id: tx.id,
        seq: tx.seq,
        eventType: 'NO_SALE',
        status: tx.status,
        deviceId: tx.deviceId,
        staffId: tx.staffId,
        staffName,
        time: tx.endTime.toISOString(),
        amount: '0.00',
        detail: 'Cash drawer opened without sale',
      });
    } else if (tx.type === 'CASH_DROP') {
      const dropAmt = tx.cashDrop ? new Decimal(tx.cashDrop.amount.toString()) : new Decimal(0);
      const dropStatus = tx.cashDrop?.status ?? 'OK';
      watchList.push({
        id: tx.id,
        seq: tx.seq,
        eventType: 'CASH_DROP',
        status: dropStatus,
        deviceId: tx.deviceId,
        staffId: tx.staffId,
        staffName,
        time: tx.endTime.toISOString(),
        amount: formatMoney(dropAmt),
        detail:
          dropStatus === 'CANCELLED'
            ? 'Cancelled cash drop'
            : `Envelope #${tx.cashDrop?.envelopeNo ?? '?'}`,
      });
    }

    if (voidedLines.length > 0 && tx.status === 'COMPLETED') {
      const voidAmt = voidedLines.reduce(
        (acc, l) => acc.plus(new Decimal(l.amount.toString())),
        new Decimal(0)
      );
      watchList.push({
        id: tx.id,
        seq: tx.seq,
        eventType: 'LINE_VOID',
        status: tx.status,
        deviceId: tx.deviceId,
        staffId: tx.staffId,
        staffName,
        time: tx.endTime.toISOString(),
        amount: formatMoney(voidAmt),
        detail: `${voidedLines.length} voided line(s): ${voidedLines.map((l) => l.description).join(', ')}`,
      });
    }
  }

  const averageBasket =
    transactionCount > 0
      ? formatMoney(roundMoney(totalSales.dividedBy(transactionCount)))
      : null;

  const grandTotal = totalSales.plus(taxTotal).plus(giftCardLoads);

  return {
    storeId,
    businessDate: dateStr,
    headline: {
      totalSales: formatMoney(totalSales),
      counterSales: formatMoney(counterSales),
      selfCheckoutSales: formatMoney(selfCheckoutSales),
      transactionCount,
      averageBasket,
      averageBasketFormula: 'netSales / completedSaleAndRefundTransactions',
      giftCardLoads: formatMoney(giftCardLoads),
      taxTotal: formatMoney(taxTotal),
      grandTotal: formatMoney(grandTotal),
    },
    salesByHour: Array.from(hourlyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([hour, v]) => ({
        hour,
        sales: formatMoney(v.sales),
        transactions: v.transactions,
      })),
    tenders: Array.from(tenderMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([tenderType, v]) => ({
        tenderType,
        count: v.count,
        amount: formatMoney(v.amount),
      })),
    departments: Array.from(deptMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, v]) => ({
        code,
        name: deptNames.get(code) ?? (code === '99' ? 'Open Department' : `Dept ${code}`),
        quantity: v.qty.toString(),
        sales: formatMoney(v.sales),
      })),
    watchList,
    dataStatus: {
      flaggedTransactions,
      quarantinedFiles: quarantinedCount,
      hasEodSummary: Boolean(eodSummary),
    },
  };
}

export interface TransactionFilter {
  storeId?: string;
  startDate?: string;
  endDate?: string;
  department?: string;
  tenderType?: string;
  eventType?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export async function searchTransactions(prisma: PrismaClient, filter: TransactionFilter) {
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 25));

  const where: Prisma.TransactionWhereInput = {};
  if (filter.storeId) where.storeId = filter.storeId;
  if (filter.startDate || filter.endDate) {
    where.businessDate = {
      gte: filter.startDate ? parseBusinessDate(filter.startDate) : undefined,
      lte: filter.endDate ? parseBusinessDate(filter.endDate) : undefined,
    };
  }
  if (filter.department) {
    where.lines = { some: { departmentCode: filter.department } };
  }
  if (filter.tenderType) {
    where.tenders = { some: { tenderType: filter.tenderType.toUpperCase() } };
  }
  if (filter.eventType) {
    const ev = filter.eventType.toUpperCase();
    if (ev === 'CANCELLED') {
      where.status = 'CANCELLED';
    } else if (ev === 'LINE_VOID') {
      where.lines = { some: { voided: true } };
    } else if (ev === 'FLAGGED') {
      where.flagged = true;
    } else {
      where.type = ev;
    }
  }
  if (filter.search) {
    const q = filter.search.trim();
    const num = Number(q);
    where.OR = [
      ...(Number.isInteger(num) ? [{ seq: num }] : []),
      { deviceId: { contains: q, mode: 'insensitive' } },
      { lines: { some: { description: { contains: q, mode: 'insensitive' } } } },
      { lines: { some: { itemCode: { contains: q, mode: 'insensitive' } } } },
    ];
  }

  const [total, rows] = await Promise.all([
    prisma.transaction.count({ where }),
    prisma.transaction.findMany({
      where,
      include: {
        lines: { select: { id: true, voided: true } },
        tenders: { select: { tenderType: true, amount: true } },
      },
      orderBy: [{ businessDate: 'desc' }, { endTime: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    total,
    page,
    pageSize,
    items: rows.map((r) => ({
      id: r.id,
      storeId: r.storeId,
      seq: r.seq,
      type: r.type,
      status: r.status,
      deviceId: r.deviceId,
      staffId: r.staffId,
      shiftNo: r.shiftNo,
      businessDate: formatBusinessDate(r.businessDate),
      endTime: r.endTime.toISOString(),
      netAmount: r.netAmount.toString(),
      taxAmount: r.taxAmount.toString(),
      giftCardLoads: r.giftCardLoads.toString(),
      grandTotal: r.grandTotal.toString(),
      flagged: r.flagged,
      lineCount: r.lines.length,
      voidedLineCount: r.lines.filter((l) => l.voided).length,
      tenders: r.tenders.map((t) => ({
        tenderType: t.tenderType,
        amount: t.amount.toString(),
      })),
    })),
  };
}

export async function getTransactionDetail(prisma: PrismaClient, id: number) {
  return prisma.transaction.findUnique({
    where: { id },
    include: {
      lines: { orderBy: { lineNo: 'asc' } },
      tenders: true,
      taxes: true,
      giftCardActivity: { orderBy: { lineNo: 'asc' } },
      cashDrop: true,
      processedFile: { select: { filename: true, formatVersion: true } },
    },
  });
}
