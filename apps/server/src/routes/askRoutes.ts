import { Router } from 'express';
import { prisma } from '../db/client.js';
import { askYourStores } from '../ask/askService.js';

export const askRouter = Router();

askRouter.post('/ask', async (req, res) => {
  try {
    const { question } = req.body as { question?: string };
    if (!question || typeof question !== 'string') {
      res.status(400).json({ error: 'question string is required' });
      return;
    }
    const response = await askYourStores(prisma, question);
    res.json(response);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

askRouter.get('/ask/history', async (_req, res) => {
  const logs = await prisma.askQueryLog.findMany({
    orderBy: { askedAt: 'desc' },
    take: 25,
  });
  res.json(logs);
});
