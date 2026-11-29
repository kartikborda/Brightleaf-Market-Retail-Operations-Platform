import { Decimal } from 'decimal.js';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { formatMoney, roundMoney } from '../lib/money.js';
import { formatBusinessDate, parseBusinessDate } from '../lib/dates.js';
import { reconcileDay } from '../reconciliation/reconciliationService.js';

const StoreOptSchema = z.enum(['BL01', 'BL02']).optional();
const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const ToolSchemas = {
  get_sales_summary: z.object({
    storeId: StoreOptSchema,
    startDate: DateSchema,
    endDate: DateSchema,
  }),
  get_department_sales: z.object({
    storeId: StoreOptSchema,
    startDate: DateSchema,
    endDate: DateSchema,
    departmentCode: z.string().max(4).optional(),
  }),
  get_tender_breakdown: z.object({
    storeId: StoreOptSchema,
    startDate: DateSchema,
    endDate: DateSchema,
  }),
  get_exception_summary: z.object({
    storeId: StoreOptSchema,
    startDate: DateSchema,
    endDate: DateSchema,
  }),
  get_reconciliation_status: z.object({
    storeId: z.enum(['BL01', 'BL02']),
    date: DateSchema,
  }),
  get_business_account_summary: z.object({
    accountId: z.string().max(20).optional(),
  }),
} as const;

export type AllowedToolName = keyof typeof ToolSchemas;

export interface ToolExecutionResult {
  tool: AllowedToolName;
  params: Record<string, unknown>;
  columns: string[];
  rows: Array<Record<string, string | number>>;
  summaryText: string;
}

export async function executeAllowedTool(
  prisma: PrismaClient,
  toolName: AllowedToolName,
  rawParams: unknown
): Promise<ToolExecutionResult> {
  switch (toolName) {
    case 'get_sales_summary': {
      const params = ToolSchemas.get_sales_summary.parse(rawParams);
      const txs = await prisma.transaction.findMany({
        where: {
          storeId: params.storeId,
          businessDate: {
            gte: parseBusinessDate(params.startDate),
            lte: parseBusinessDate(params.endDate),
          },
          status: 'COMPLETED',
          type: { in: ['SALE', 'REFUND'] },
        },
        include: { lines: true, giftCardActivity: true },
      });

      const byStore = new Map<
        string,
        { net: Decimal; counter: Decimal; sco: Decimal; tax: Decimal; gc: Decimal; count: number }
      >();

      for (const tx of txs) {
        const entry = byStore.get(tx.storeId) ?? {
          net: new Decimal(0),
          counter: new Decimal(0),
          sco: new Decimal(0),
          tax: new Decimal(0),
          gc: new Decimal(0),
          count: 0,
        };
        entry.count += 1;
        let txNet = new Decimal(0);
        for (const l of tx.lines) {
          if (!l.voided) txNet = txNet.plus(new Decimal(l.amount.toString()));
        }
        entry.net = entry.net.plus(txNet);
        if (tx.deviceId.startsWith('R')) entry.counter = entry.counter.plus(txNet);
        else if (tx.deviceId.startsWith('K')) entry.sco = entry.sco.plus(txNet);
        entry.tax = entry.tax.plus(new Decimal(tx.taxAmount.toString()));
        for (const g of tx.giftCardActivity) {
          entry.gc = entry.gc.plus(new Decimal(g.amount.toString()));
        }
        byStore.set(tx.storeId, entry);
      }

      const rows = Array.from(byStore.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([store, v]) => ({
          store,
          transactions: v.count,
          netSales: `$${formatMoney(v.net)}`,
          counterSales: `$${formatMoney(v.counter)}`,
          selfCheckoutSales: `$${formatMoney(v.sco)}`,
          avgBasket: v.count > 0 ? `$${formatMoney(roundMoney(v.net.dividedBy(v.count)))}` : '$0.00',
          tax: `$${formatMoney(v.tax)}`,
          giftCardLoads: `$${formatMoney(v.gc)}`,
        }));

      return {
        tool: toolName,
        params,
        columns: [
          'store',
          'transactions',
          'netSales',
          'counterSales',
          'selfCheckoutSales',
          'avgBasket',
          'tax',
          'giftCardLoads',
        ],
        rows,
        summaryText:
          rows.length === 0
            ? `No completed sales or refunds found between ${params.startDate} and ${params.endDate}.`
            : `Sales summary from ${params.startDate} to ${params.endDate}: ${rows
                .map((r) => `${r.store}: ${r.netSales} net sales across ${r.transactions} transactions`)
                .join('; ')}.`,
      };
    }

    case 'get_department_sales': {
      const params = ToolSchemas.get_department_sales.parse(rawParams);
      const [lines, depts] = await Promise.all([
        prisma.transactionLine.findMany({
          where: {
            voided: false,
            departmentCode: params.departmentCode,
            transaction: {
              storeId: params.storeId,
              businessDate: {
                gte: parseBusinessDate(params.startDate),
                lte: parseBusinessDate(params.endDate),
              },
              status: 'COMPLETED',
              type: { in: ['SALE', 'REFUND'] },
            },
          },
        }),
        prisma.department.findMany(),
      ]);

      const deptNames = new Map(depts.map((d) => [d.code, d.name]));
      const agg = new Map<string, { qty: Decimal; sales: Decimal }>();
      for (const l of lines) {
        const code = l.departmentCode ?? 'UNKNOWN';
        const cur = agg.get(code) ?? { qty: new Decimal(0), sales: new Decimal(0) };
        cur.qty = cur.qty.plus(new Decimal(l.quantity.toString()));
        cur.sales = cur.sales.plus(new Decimal(l.amount.toString()));
        agg.set(code, cur);
      }

      const rows = Array.from(agg.entries())
        .sort(([, a], [, b]) => b.sales.comparedTo(a.sales))
        .map(([code, v]) => ({
          departmentCode: code,
          departmentName: deptNames.get(code) ?? (code === '99' ? 'Open Department' : `Dept ${code}`),
          quantity: v.qty.toString(),
          netSales: `$${formatMoney(v.sales)}`,
        }));

      return {
        tool: toolName,
        params,
        columns: ['departmentCode', 'departmentName', 'quantity', 'netSales'],
        rows,
        summaryText:
          rows.length === 0
            ? `No department sales found for ${params.startDate} to ${params.endDate}.`
            : `Department sales (${params.startDate} to ${params.endDate}): top department is ${rows[0].departmentName} (${rows[0].netSales}).`,
      };
    }

    case 'get_tender_breakdown': {
      const params = ToolSchemas.get_tender_breakdown.parse(rawParams);
      const tenders = await prisma.transactionTender.findMany({
        where: {
          transaction: {
            storeId: params.storeId,
            businessDate: {
              gte: parseBusinessDate(params.startDate),
              lte: parseBusinessDate(params.endDate),
            },
            status: 'COMPLETED',
            type: { in: ['SALE', 'REFUND'] },
          },
        },
      });

      const agg = new Map<string, { count: number; amount: Decimal }>();
      for (const t of tenders) {
        const cur = agg.get(t.tenderType) ?? { count: 0, amount: new Decimal(0) };
        cur.count += 1;
        cur.amount = cur.amount.plus(new Decimal(t.amount.toString()));
        agg.set(t.tenderType, cur);
      }

      const rows = Array.from(agg.entries())
        .sort(([, a], [, b]) => b.amount.comparedTo(a.amount))
        .map(([tenderType, v]) => ({
          tenderType,
          count: v.count,
          amount: `$${formatMoney(v.amount)}`,
        }));

      return {
        tool: toolName,
        params,
        columns: ['tenderType', 'count', 'amount'],
        rows,
        summaryText:
          rows.length === 0
            ? `No tender records found for ${params.startDate} to ${params.endDate}.`
            : `Tender breakdown (${params.startDate} to ${params.endDate}): ${rows
                .map((r) => `${r.tenderType}: ${r.amount} (${r.count})`)
                .join(', ')}.`,
      };
    }

    case 'get_exception_summary': {
      const params = ToolSchemas.get_exception_summary.parse(rawParams);
      const [txs, staffList] = await Promise.all([
        prisma.transaction.findMany({
          where: {
            storeId: params.storeId,
            businessDate: {
              gte: parseBusinessDate(params.startDate),
              lte: parseBusinessDate(params.endDate),
            },
          },
          include: { lines: true, cashDrop: true },
        }),
        prisma.staff.findMany(),
      ]);

      const staffMap = new Map(staffList.map((s) => [`${s.storeId}:${s.staffId}`, s.name]));
      const byStaff = new Map<
        string,
        {
          storeId: string;
          staffId: string;
          staffName: string;
          lineVoids: number;
          cancelledTx: number;
          refunds: number;
          noSales: number;
        }
      >();

      const getEntry = (storeId: string, staffId: string) => {
        const k = `${storeId}:${staffId}`;
        let e = byStaff.get(k);
        if (!e) {
          e = {
            storeId,
            staffId,
            staffName: staffId === '0' ? 'Self-Checkout' : (staffMap.get(k) ?? `Staff ${staffId}`),
            lineVoids: 0,
            cancelledTx: 0,
            refunds: 0,
            noSales: 0,
          };
          byStaff.set(k, e);
        }
        return e;
      };

      for (const tx of txs) {
        const voidCount = tx.lines.filter((l) => l.voided).length;
        if (voidCount > 0) getEntry(tx.storeId, tx.staffId).lineVoids += voidCount;
        if (tx.status === 'CANCELLED') getEntry(tx.storeId, tx.staffId).cancelledTx += 1;
        if (tx.type === 'REFUND') getEntry(tx.storeId, tx.staffId).refunds += 1;
        if (tx.type === 'NO_SALE') getEntry(tx.storeId, tx.staffId).noSales += 1;
      }

      const rows = Array.from(byStaff.values()).sort(
        (a, b) => b.lineVoids + b.cancelledTx - (a.lineVoids + a.cancelledTx)
      );

      return {
        tool: toolName,
        params,
        columns: ['storeId', 'staffId', 'staffName', 'lineVoids', 'cancelledTx', 'refunds', 'noSales'],
        rows,
        summaryText:
          rows.length === 0
            ? `No exceptions found for ${params.startDate} to ${params.endDate}.`
            : `Exception summary (${params.startDate} to ${params.endDate}): ${rows[0].staffName} (${rows[0].storeId}) had ${rows[0].lineVoids} line voids, ${rows[0].cancelledTx} cancelled transactions, ${rows[0].refunds} refunds, and ${rows[0].noSales} no-sales.`,
      };
    }

    case 'get_reconciliation_status': {
      const params = ToolSchemas.get_reconciliation_status.parse(rawParams);
      const recon = await reconcileDay(prisma, params.storeId, params.date);
      const rows = recon.summaryTotals.map((t) => ({
        metric: t.label,
        reported: t.reported ?? 'N/A',
        computed: t.computed ?? 'N/A',
        difference: t.difference ?? 'N/A',
        status: t.status,
      }));
      return {
        tool: toolName,
        params,
        columns: ['metric', 'reported', 'computed', 'difference', 'status'],
        rows,
        summaryText: `Reconciliation for ${params.storeId} on ${params.date}: overall status is ${recon.overallStatus}.`,
      };
    }

    case 'get_business_account_summary': {
      const params = ToolSchemas.get_business_account_summary.parse(rawParams);
      const accounts = await prisma.businessAccount.findMany({
        where: params.accountId ? { accountId: params.accountId } : undefined,
        include: { charges: true },
        orderBy: { accountId: 'asc' },
      });

      const rows = accounts.map((a) => {
        const total = a.charges.reduce(
          (acc, c) => acc.plus(new Decimal(c.amount.toString())),
          new Decimal(0)
        );
        const lastDate = a.charges
          .map((c) => formatBusinessDate(c.businessDate))
          .sort()
          .pop();
        return {
          accountId: a.accountId,
          businessName: a.businessName,
          homeStore: a.homeStore,
          status: a.status,
          chargeCount: a.charges.length,
          totalCharged: `$${formatMoney(total)}`,
          lastChargeDate: lastDate ?? 'None',
        };
      });

      return {
        tool: toolName,
        params,
        columns: [
          'accountId',
          'businessName',
          'homeStore',
          'status',
          'chargeCount',
          'totalCharged',
          'lastChargeDate',
        ],
        rows,
        summaryText: `Found ${rows.length} business account(s).`,
      };
    }
  }
}
