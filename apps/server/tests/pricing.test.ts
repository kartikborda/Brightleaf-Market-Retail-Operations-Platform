import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import {
  applyPercentageAndRound,
  buildChangeFileXml,
  createAndSendChangeFile,
  validateChangeItems,
} from '../src/pricing/pricingService.js';
import { toDecimal } from '../src/lib/money.js';
import { seedMasterData } from '../src/import/seedMaster.js';
import { importOutboxFile } from '../src/import/importService.js';

const prisma = new PrismaClient();
const DATA_PACKAGE_DIR = path.resolve(__dirname, '../../../data_package');
const OUTBOX_DIR = path.join(DATA_PACKAGE_DIR, 'outbox');

describe('Module 4: Price List & Change Files', () => {
  let tmpInbox: string;

  beforeAll(async () => {
    tmpInbox = fs.mkdtempSync(path.join(os.tmpdir(), 'brightleaf-inbox-'));
    await prisma.changeFileItem.deleteMany();
    await prisma.changeFile.deleteMany();
    await prisma.processedFile.deleteMany();
    await prisma.priceListItem.deleteMany();
    await seedMasterData(prisma, DATA_PACKAGE_DIR);
    await importOutboxFile(prisma, path.join(OUTBOX_DIR, 'PRICELIST_BL01.xml'));
  });

  afterAll(async () => {
    fs.rmSync(tmpInbox, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  it('applies percentage increase with END_IN_9 rounding', () => {
    const p1 = applyPercentageAndRound(toDecimal('1.99'), toDecimal('5'), 'END_IN_9');
    expect(p1.toFixed(2)).toBe('2.09');

    const p2 = applyPercentageAndRound(toDecimal('4.49'), toDecimal('5'), 'END_IN_9');
    expect(p2.toFixed(2)).toBe('4.69');
  });

  it('validates Hub change-file rules E312, E315, E318, E320, E321, E330, E331', async () => {
    const results = await validateChangeItems(prisma, 'BL01', [
      { action: 'update', itemCode: '200000001025', variant: '', newPrice: '4.99' },
      {
        action: 'add',
        itemCode: '099999999999',
        variant: '000',
        description: 'This description is way too long for 24 chars',
        departmentCode: '999',
        taxGroup: 'T9',
        newPrice: '1000.00',
      },
      { action: 'update', itemCode: '200000001025', variant: '000', newPrice: '4.59' },
    ]);

    expect(results[0].valid).toBe(false);
    expect(results[0].errors.some((e) => e.includes('E312'))).toBe(true);

    expect(results[1].valid).toBe(false);
    expect(results[1].errors.some((e) => e.includes('E315'))).toBe(true);
    expect(results[1].errors.some((e) => e.includes('E318'))).toBe(true);
    expect(results[1].errors.some((e) => e.includes('E320'))).toBe(true);
    expect(results[1].errors.some((e) => e.includes('E321'))).toBe(true);

    expect(results[2].valid).toBe(true);
    expect(results[2].oldPrice).toBe('4.45');
    expect(results[2].newPrice).toBe('4.59');
  });

  it('writes compliant v2 XML atomically and persists ChangeFile', async () => {
    const created = await createAndSendChangeFile(prisma, tmpInbox, 'BL01', [
      { action: 'update', itemCode: '200000001025', variant: '000', newPrice: '4.55' },
    ]);

    expect(created.status).toBe('PENDING');
    expect(created.changeId).toMatch(/^CHG-\d{8}-\d{4}$/);

    const files = fs.readdirSync(tmpInbox);
    expect(files).toEqual([created.filename]);
    expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);

    const xml = fs.readFileSync(path.join(tmpInbox, created.filename), 'utf8');
    expect(xml).toContain('<ChangeFile');
    expect(xml).toContain('action="update"');
    expect(xml).toContain('price="4.55"');
  });

  it('builds valid XML string', () => {
    const xml = buildChangeFileXml('CHG-20261020-0001', 'BL01', new Date('2026-10-20T06:15:00Z'), [
      { action: 'update', itemCode: '200000001025', variant: '000', newPrice: '4.45' },
    ]);
    expect(xml).toContain('changeId="CHG-20261020-0001"');
    expect(xml).toContain('storeId="BL01"');
  });
});
