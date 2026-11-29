import path from 'node:path';
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../db/client.js';
import {
  applyPercentageAndRound,
  createAndSendChangeFile,
  PriceChangeItemInput,
  RoundingRule,
  validateChangeItems,
} from '../pricing/pricingService.js';
import { formatMoney, toDecimal } from '../lib/money.js';
import { formatBusinessDate } from '../lib/dates.js';

const RUNTIME_INBOX_DIR = path.resolve(
  process.cwd(),
  process.env.RUNTIME_INBOX_DIR ?? '../../runtime/inbox'
);

export const pricingRouter = Router();

pricingRouter.get('/departments', async (_req, res) => {
  const depts = await prisma.department.findMany({ orderBy: { code: 'asc' } });
  res.json(depts);
});

pricingRouter.get('/tax-groups', async (_req, res) => {
  const groups = await prisma.taxGroup.findMany({ orderBy: { code: 'asc' } });
  res.json(groups);
});

pricingRouter.get('/pricelist', async (req, res) => {
  try {
    const storeId = String(req.query.storeId ?? 'BL01');
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const dept = typeof req.query.dept === 'string' ? req.query.dept.trim() : '';
    const taxGroup = typeof req.query.taxGroup === 'string' ? req.query.taxGroup.trim() : '';
    const minAge = req.query.minAge !== undefined && req.query.minAge !== '' ? Number(req.query.minAge) : undefined;

    const where: Prisma.PriceListItemWhereInput = { storeId };
    if (dept) where.departmentCode = dept;
    if (taxGroup) where.taxGroup = taxGroup;
    if (minAge !== undefined && Number.isInteger(minAge)) where.minAge = minAge;
    if (search) {
      where.OR = [
        { itemCode: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }

    const items = await prisma.priceListItem.findMany({
      where,
      orderBy: [{ departmentCode: 'asc' }, { itemCode: 'asc' }, { variant: 'asc' }],
    });
    res.json(items);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

pricingRouter.post('/price-changes/bulk-preview', async (req, res) => {
  try {
    const { storeId, itemKeys, percentChange, roundingRule } = req.body as {
      storeId: string;
      itemKeys: Array<{ itemCode: string; variant: string }>;
      percentChange: string | number;
      roundingRule?: RoundingRule;
    };

    const pct = toDecimal(percentChange);
    const rule: RoundingRule = roundingRule ?? 'NEAREST_CENT';

    const dbItems = await prisma.priceListItem.findMany({
      where: {
        storeId,
        OR: itemKeys.map((k) => ({ itemCode: k.itemCode, variant: k.variant })),
      },
    });

    const inputs: PriceChangeItemInput[] = dbItems.map((it) => {
      const next = applyPercentageAndRound(toDecimal(it.price.toString()), pct, rule);
      return {
        action: 'update',
        itemCode: it.itemCode,
        variant: it.variant,
        newPrice: formatMoney(next),
      };
    });

    const preview = await validateChangeItems(prisma, storeId, inputs);
    res.json({ storeId, percentChange: pct.toString(), roundingRule: rule, items: preview });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

pricingRouter.post('/price-changes/preview', async (req, res) => {
  try {
    const { storeId, items } = req.body as {
      storeId: string;
      items: PriceChangeItemInput[];
    };
    const preview = await validateChangeItems(prisma, storeId, items);
    res.json({ storeId, items: preview });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

pricingRouter.post('/price-changes/send', async (req, res) => {
  try {
    const { storeId, items } = req.body as {
      storeId: string;
      items: PriceChangeItemInput[];
    };
    const changeFile = await createAndSendChangeFile(prisma, RUNTIME_INBOX_DIR, storeId, items);
    res.status(201).json(changeFile);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

pricingRouter.get('/price-changes', async (req, res) => {
  const storeId = typeof req.query.storeId === 'string' && req.query.storeId ? req.query.storeId : undefined;
  const files = await prisma.changeFile.findMany({
    where: storeId ? { storeId } : undefined,
    include: { items: true },
    orderBy: { createdAt: 'desc' },
  });
  res.json(files);
});

pricingRouter.get('/business-accounts', async (_req, res) => {
  const accounts = await prisma.businessAccount.findMany({
    orderBy: { accountId: 'asc' },
    include: {
      charges: {
        orderBy: [{ businessDate: 'desc' }, { transactionSeq: 'desc' }],
      },
    },
  });
  res.json(
    accounts.map((a) => ({
      ...a,
      creditLimit: a.creditLimit.toString(),
      totalCharged: a.charges
        .reduce((acc, c) => acc.plus(toDecimal(c.amount.toString())), toDecimal(0))
        .toFixed(2),
      charges: a.charges.map((c) => ({
        ...c,
        amount: c.amount.toString(),
        businessDate: formatBusinessDate(c.businessDate),
      })),
    }))
  );
});

pricingRouter.get('/business-accounts/:accountId/statement', async (req, res) => {
  try {
    const { accountId } = req.params;
    const month = typeof req.query.month === 'string' ? req.query.month : '2026-10';
    if (!/^\d{4}-\d{2}$/.test(month)) {
      res.status(400).json({ error: 'month must be YYYY-MM' });
      return;
    }

    const account = await prisma.businessAccount.findUnique({ where: { accountId } });
    if (!account) {
      res.status(404).json({ error: 'Business account not found' });
      return;
    }

    const start = new Date(`${month}-01T00:00:00.000Z`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));

    const charges = await prisma.accountCharge.findMany({
      where: {
        accountId,
        businessDate: { gte: start, lt: end },
      },
      orderBy: [{ businessDate: 'asc' }, { transactionSeq: 'asc' }],
    });

    const totalCharges = charges.reduce(
      (acc, c) => acc.plus(toDecimal(c.amount.toString())),
      toDecimal(0)
    );

    res.json({
      account: {
        ...account,
        creditLimit: account.creditLimit.toString(),
      },
      month,
      statementPeriod: `${month}-01 to ${new Date(end.getTime() - 86400000).toISOString().slice(0, 10)}`,
      openingBalance: '0.00',
      totalCharges: formatMoney(totalCharges),
      totalPayments: '0.00',
      amountDue: formatMoney(totalCharges),
      charges: charges.map((c) => ({
        ...c,
        amount: c.amount.toString(),
        businessDate: formatBusinessDate(c.businessDate),
      })),
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
