import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { toDecimal } from '../lib/money.js';

function parseCsv(content: string): Array<Record<string, string>> {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cols = line.split(',').map((c) => c.trim());
    const row: Record<string, string> = {};
    headers.forEach((h, i) => {
      row[h] = cols[i] ?? '';
    });
    return row;
  });
}

export async function seedMasterData(prisma: PrismaClient, dataPackageDir: string): Promise<void> {
  const storesCsv = fs.readFileSync(path.join(dataPackageDir, 'master', 'stores.csv'), 'utf8');
  for (const row of parseCsv(storesCsv)) {
    await prisma.store.upsert({
      where: { storeId: row.store_id },
      create: {
        storeId: row.store_id,
        storeName: row.store_name,
        address: row.address,
        city: row.city,
        state: row.state,
        timezone: row.timezone,
      },
      update: {
        storeName: row.store_name,
        address: row.address,
        city: row.city,
        state: row.state,
        timezone: row.timezone,
      },
    });
  }

  const devicesCsv = fs.readFileSync(path.join(dataPackageDir, 'master', 'devices.csv'), 'utf8');
  for (const row of parseCsv(devicesCsv)) {
    await prisma.device.upsert({
      where: { storeId_deviceId: { storeId: row.store_id, deviceId: row.device_id } },
      create: {
        storeId: row.store_id,
        deviceId: row.device_id,
        deviceType: row.device_type,
        displayName: row.display_name,
      },
      update: {
        deviceType: row.device_type,
        displayName: row.display_name,
      },
    });
  }

  const staffCsv = fs.readFileSync(path.join(dataPackageDir, 'master', 'staff.csv'), 'utf8');
  for (const row of parseCsv(staffCsv)) {
    await prisma.staff.upsert({
      where: { storeId_staffId: { storeId: row.store_id, staffId: row.staff_id } },
      create: {
        storeId: row.store_id,
        staffId: row.staff_id,
        name: row.name,
        role: row.role,
      },
      update: {
        name: row.name,
        role: row.role,
      },
    });
  }

  const accountsCsv = fs.readFileSync(
    path.join(dataPackageDir, 'business_accounts.csv'),
    'utf8'
  );
  for (const row of parseCsv(accountsCsv)) {
    await prisma.businessAccount.upsert({
      where: { accountId: row.account_id },
      create: {
        accountId: row.account_id,
        businessName: row.business_name,
        homeStore: row.home_store,
        creditLimit: toDecimal(row.credit_limit),
        terms: row.terms,
        status: row.status,
      },
      update: {
        businessName: row.business_name,
        homeStore: row.home_store,
        creditLimit: toDecimal(row.credit_limit),
        terms: row.terms,
        status: row.status,
      },
    });
  }
}
