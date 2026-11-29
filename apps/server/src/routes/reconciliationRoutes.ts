import { Router } from 'express';
import { prisma } from '../db/client.js';
import { reconcileDay } from '../reconciliation/reconciliationService.js';

export const reconciliationRouter = Router();

reconciliationRouter.get('/reconciliation', async (req, res) => {
  try {
    const storeId = String(req.query.storeId ?? 'BL01');
    const date = String(req.query.date ?? '2026-10-01');
    const result = await reconcileDay(prisma, storeId, date);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
