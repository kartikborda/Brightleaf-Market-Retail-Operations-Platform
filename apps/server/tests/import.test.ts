import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'node:path';
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { seedMasterData } from '../src/import/seedMaster.js';
import { importOutboxFile } from '../src/import/importService.js';

const prisma = new PrismaClient();
const DATA_PACKAGE_DIR = path.resolve(__dirname, '../../../data_package');
const OUTBOX_DIR = path.join(DATA_PACKAGE_DIR, 'outbox');

describe('Live DB Import, Idempotency & Quarantine', () => {
  beforeAll(async () => {
    await prisma.accountCharge.deleteMany();
    await prisma.cashDrop.deleteMany();
    await prisma.giftCardActivity.deleteMany();
    await prisma.transactionTax.deleteMany();
    await prisma.transactionTender.deleteMany();
    await prisma.transactionLine.deleteMany();
    await prisma.transaction.deleteMany();
    await prisma.shiftSummary.deleteMany();
    await prisma.eodSummary.deleteMany();
    await prisma.processedFile.deleteMany();
    await prisma.priceListItem.deleteMany();
    await seedMasterData(prisma, DATA_PACKAGE_DIR);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('imports pricelist, TLOGs, skips duplicates, and quarantines damaged files', async () => {
    const pl = await importOutboxFile(prisma, path.join(OUTBOX_DIR, 'PRICELIST_BL01.xml'));
    expect(pl.status).toBe('IMPORTED');

    const t1 = await importOutboxFile(prisma, path.join(OUTBOX_DIR, 'TLOG_BL01_000001.xml'));
    expect(t1.status).toBe('IMPORTED');
    expect(t1.recordsAccepted).toBe(40);

    // Re-importing same file must be skipped
    const t1Dup = await importOutboxFile(prisma, path.join(OUTBOX_DIR, 'TLOG_BL01_000001.xml'));
    expect(t1Dup.status).toBe('DUPLICATE_SKIPPED');

    // Duplicate file pair TLOG_BL02_000052.xml and TLOG_BL02_000052-1.xml
    const b52 = await importOutboxFile(prisma, path.join(OUTBOX_DIR, 'TLOG_BL02_000052.xml'));
    expect(b52.status).toBe('IMPORTED');
    const b52Dup = await importOutboxFile(prisma, path.join(OUTBOX_DIR, 'TLOG_BL02_000052-1.xml'));
    expect(b52Dup.status).toBe('DUPLICATE_SKIPPED');

    // Damaged XML file quarantined without crashing
    const badXml = await importOutboxFile(prisma, path.join(OUTBOX_DIR, 'TLOG_BL02_000047.xml'));
    expect(badXml.status).toBe('QUARANTINED');
    expect(badXml.reason).toContain('XML parse error');

    // Damaged JSON file quarantined without crashing
    const badJson = await importOutboxFile(prisma, path.join(OUTBOX_DIR, 'TLOG_BL01_000079.json'));
    expect(badJson.status).toBe('QUARANTINED');

    // Verify DB state
    const txCount = await prisma.transaction.count();
    expect(txCount).toBe(40 + b52.recordsAccepted);

    const quarantined = await prisma.processedFile.count({ where: { status: 'QUARANTINED' } });
    expect(quarantined).toBe(2);
  });
});
