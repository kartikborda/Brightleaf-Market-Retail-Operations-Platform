import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { prisma } from './db/client.js';
import { seedMasterData } from './import/seedMaster.js';
import { OutboxWatcher } from './connector/outboxWatcher.js';
import { dashboardRouter } from './routes/dashboardRoutes.js';
import { reconciliationRouter } from './routes/reconciliationRoutes.js';
import { pricingRouter } from './routes/pricingRoutes.js';
import { invoiceRouter } from './routes/invoiceRoutes.js';
import { askRouter } from './routes/askRoutes.js';

const PORT = Number(process.env.PORT ?? 3001);
const DATA_PACKAGE_DIR = path.resolve(
  process.cwd(),
  process.env.DATA_PACKAGE_DIR ?? '../../data_package'
);
const RUNTIME_OUTBOX_DIR = path.resolve(
  process.cwd(),
  process.env.RUNTIME_OUTBOX_DIR ?? '../../runtime/outbox'
);

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api', dashboardRouter);
app.use('/api', reconciliationRouter);
app.use('/api', pricingRouter);
app.use('/api', invoiceRouter);
app.use('/api', askRouter);

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, db: 'connected' });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.get('/api/stores', async (_req, res) => {
  const stores = await prisma.store.findMany({
    orderBy: { storeId: 'asc' },
    include: { devices: true },
  });
  res.json(stores);
});

app.get('/api/imports', async (_req, res) => {
  const files = await prisma.processedFile.findMany({
    orderBy: { processedAt: 'desc' },
    take: 200,
  });
  res.json(files);
});

async function main() {
  await seedMasterData(prisma, DATA_PACKAGE_DIR);

  const watcher = new OutboxWatcher(prisma, RUNTIME_OUTBOX_DIR, (result) => {
    if (result.status !== 'IGNORED') {
      console.log(
        `[Import] ${result.filename} -> ${result.status} (accepted=${result.recordsAccepted}, dup=${result.recordsDuplicate}, flagged=${result.recordsFlagged})`
      );
    }
  });
  await watcher.start();

  const server = app.listen(PORT, () => {
    console.log(`Brightleaf Market server listening on http://localhost:${PORT}`);
  });

  const shutdown = async () => {
    await watcher.stop();
    await prisma.$disconnect();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
