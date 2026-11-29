import { Router } from 'express';
import { prisma } from '../db/client.js';
import {
  getAvailableDates,
  getDailyDashboard,
  getTransactionDetail,
  searchTransactions,
} from '../dashboard/dashboardService.js';

export const dashboardRouter = Router();

dashboardRouter.get('/dates', async (req, res) => {
  try {
    const storeId = typeof req.query.storeId === 'string' ? req.query.storeId : undefined;
    const dates = await getAvailableDates(prisma, storeId);
    res.json(dates);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

dashboardRouter.get('/dashboard', async (req, res) => {
  try {
    const storeId = String(req.query.storeId ?? 'BL01');
    const date = String(req.query.date ?? '2026-10-01');
    const data = await getDailyDashboard(prisma, storeId, date);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

dashboardRouter.get('/transactions', async (req, res) => {
  try {
    const result = await searchTransactions(prisma, {
      storeId: typeof req.query.storeId === 'string' && req.query.storeId ? req.query.storeId : undefined,
      startDate: typeof req.query.startDate === 'string' && req.query.startDate ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' && req.query.endDate ? req.query.endDate : undefined,
      department: typeof req.query.department === 'string' && req.query.department ? req.query.department : undefined,
      tenderType: typeof req.query.tenderType === 'string' && req.query.tenderType ? req.query.tenderType : undefined,
      eventType: typeof req.query.eventType === 'string' && req.query.eventType ? req.query.eventType : undefined,
      search: typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : 25,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

dashboardRouter.get('/transactions/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid transaction ID' });
      return;
    }
    const tx = await getTransactionDetail(prisma, id);
    if (!tx) {
      res.status(404).json({ error: 'Transaction not found' });
      return;
    }
    res.json(tx);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
