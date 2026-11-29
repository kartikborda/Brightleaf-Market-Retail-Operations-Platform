import fs from 'node:fs';
import path from 'node:path';
import { Decimal } from 'decimal.js';
import { PrismaClient } from '@prisma/client';
import { formatMoney, roundMoney, toDecimal } from '../lib/money.js';

export type RoundingRule = 'NEAREST_CENT' | 'END_IN_9' | 'END_IN_5_OR_9';

export interface PriceChangeItemInput {
  action: 'update' | 'add' | 'deactivate';
  itemCode: string;
  variant: string;
  description?: string;
  departmentCode?: string;
  newPrice?: string;
  taxGroup?: string;
  minAge?: number;
  unit?: string;
  containers?: number;
}

export interface PreviewItemResult {
  action: 'update' | 'add' | 'deactivate';
  itemCode: string;
  variant: string;
  description: string | null;
  oldPrice: string | null;
  newPrice: string | null;
  valid: boolean;
  errors: string[];
}

export function applyPercentageAndRound(
  currentPrice: Decimal,
  percentChange: Decimal,
  rule: RoundingRule
): Decimal {
  const factor = new Decimal(1).plus(percentChange.dividedBy(100));
  const raw = roundMoney(currentPrice.times(factor));

  if (rule === 'END_IN_9') {
    // Round to nearest $0.10 then subtract $0.01 (e.g. 2.45 -> 2.49, 3.12 -> 3.09)
    const cents = raw.times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
    const baseTen = Math.round(cents / 10) * 10;
    const targetCents = Math.max(9, baseTen - 1);
    return new Decimal(targetCents).dividedBy(100).toDecimalPlaces(2);
  }

  if (rule === 'END_IN_5_OR_9') {
    const cents = raw.times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
    const lastDigit = cents % 10;
    let adjusted = cents;
    if (lastDigit <= 2) adjusted = cents - lastDigit - 1; // e.g. 2.02 -> 1.99
    else if (lastDigit <= 7) adjusted = cents - lastDigit + 5; // -> x.x5
    else adjusted = cents - lastDigit + 9; // -> x.x9
    return new Decimal(Math.max(5, adjusted)).dividedBy(100).toDecimalPlaces(2);
  }

  return raw;
}

function escapeXml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function formatCreatedTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export async function validateChangeItems(
  prisma: PrismaClient,
  storeId: string,
  items: PriceChangeItemInput[]
): Promise<PreviewItemResult[]> {
  const [existingItems, departments, taxGroups] = await Promise.all([
    prisma.priceListItem.findMany({ where: { storeId } }),
    prisma.department.findMany(),
    prisma.taxGroup.findMany(),
  ]);

  const itemMap = new Map(existingItems.map((i) => [`${i.itemCode}:${i.variant}`, i]));
  const deptSet = new Set(departments.map((d) => d.code));
  const taxSet = new Set(taxGroups.map((t) => t.code));

  return items.map((item) => {
    const errors: string[] = [];
    const variant = item.variant?.trim() ?? '';
    if (!variant) {
      errors.push('E312: Variant is required (use 000 for base item).');
    }

    const existing = itemMap.get(`${item.itemCode}:${variant}`);
    if ((item.action === 'update' || item.action === 'deactivate') && !existing) {
      errors.push(`E330: Item ${item.itemCode}:${variant} does not exist in store ${storeId}.`);
    }
    if (item.action === 'add' && existing) {
      errors.push(`E331: Item ${item.itemCode}:${variant} already exists in store ${storeId}.`);
    }

    if (item.description !== undefined && item.description.length > 24) {
      errors.push('E315: Description must be at most 24 characters.');
    }

    if (item.action === 'update' || item.action === 'add') {
      if (!item.newPrice) {
        errors.push('E318: Price is required.');
      } else {
        try {
          const p = toDecimal(item.newPrice);
          if (p.lte(0) || p.gt(999.99) || p.decimalPlaces() > 2) {
            errors.push('E318: Price must be > 0.00, <= 999.99, and at most 2 decimal places.');
          }
        } catch {
          errors.push('E318: Invalid price format.');
        }
      }
    }

    if (item.action === 'add') {
      if (!item.description || item.description.trim() === '') {
        errors.push('Description is required for add.');
      }
      if (!item.departmentCode || !deptSet.has(item.departmentCode)) {
        errors.push(`E320: Department "${item.departmentCode ?? ''}" does not exist.`);
      }
      if (!item.taxGroup || !taxSet.has(item.taxGroup)) {
        errors.push(`E321: Tax group "${item.taxGroup ?? ''}" does not exist.`);
      }
    } else {
      if (item.departmentCode && !deptSet.has(item.departmentCode)) {
        errors.push(`E320: Department "${item.departmentCode}" does not exist.`);
      }
      if (item.taxGroup && !taxSet.has(item.taxGroup)) {
        errors.push(`E321: Tax group "${item.taxGroup}" does not exist.`);
      }
    }

    return {
      action: item.action,
      itemCode: item.itemCode,
      variant,
      description: item.description ?? existing?.description ?? null,
      oldPrice: existing ? existing.price.toFixed(2) : null,
      newPrice: item.newPrice ? formatMoney(toDecimal(item.newPrice)) : null,
      valid: errors.length === 0,
      errors,
    };
  });
}

export function buildChangeFileXml(
  changeId: string,
  storeId: string,
  created: Date,
  items: PriceChangeItemInput[]
): string {
  const itemLines = items
    .map((it) => {
      const attrs: string[] = [
        `action="${escapeXml(it.action)}"`,
        `code="${escapeXml(it.itemCode)}"`,
        `variant="${escapeXml(it.variant)}"`,
      ];
      if (it.description !== undefined) attrs.push(`description="${escapeXml(it.description)}"`);
      if (it.departmentCode !== undefined) attrs.push(`dept="${escapeXml(it.departmentCode)}"`);
      if (it.newPrice !== undefined) {
        attrs.push(`price="${formatMoney(toDecimal(it.newPrice))}"`);
      }
      if (it.taxGroup !== undefined) attrs.push(`taxGroup="${escapeXml(it.taxGroup)}"`);
      if (it.minAge !== undefined) attrs.push(`minAge="${it.minAge}"`);
      if (it.unit !== undefined) attrs.push(`unit="${escapeXml(it.unit)}"`);
      if (it.containers !== undefined) attrs.push(`containers="${it.containers}"`);
      return `    <Item ${attrs.join(' ')}/>`;
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<ChangeFile changeId="${escapeXml(changeId)}" storeId="${escapeXml(storeId)}" created="${formatCreatedTimestamp(created)}">`,
    '  <Items>',
    itemLines,
    '  </Items>',
    '</ChangeFile>',
    '',
  ].join('\n');
}

export async function createAndSendChangeFile(
  prisma: PrismaClient,
  inboxDir: string,
  storeId: string,
  items: PriceChangeItemInput[],
  options?: { allowInvalidForTest?: boolean }
) {
  if (items.length === 0) {
    throw new Error('At least one item is required in a change file.');
  }

  const previews = await validateChangeItems(prisma, storeId, items);
  if (!options?.allowInvalidForTest) {
    const invalid = previews.filter((p) => !p.valid);
    if (invalid.length > 0) {
      throw new Error(
        `Validation failed for ${invalid.length} item(s): ${invalid[0].errors.join('; ')}`
      );
    }
  }

  const now = new Date();
  const datePart = now.toISOString().slice(0, 10).replaceAll('-', '');
  const existingCount = await prisma.changeFile.count({
    where: { changeId: { startsWith: `CHG-${datePart}-` } },
  });
  const changeId = `CHG-${datePart}-${String(existingCount + 1).padStart(4, '0')}`;
  const filename = `${changeId}_${storeId}.xml`;

  const xmlContent = buildChangeFileXml(changeId, storeId, now, items);

  if (!fs.existsSync(inboxDir)) {
    fs.mkdirSync(inboxDir, { recursive: true });
  }

  // Atomic write: <filename>.tmp -> rename to <filename>
  const tmpPath = path.join(inboxDir, `${filename}.tmp`);
  const finalPath = path.join(inboxDir, filename);
  fs.writeFileSync(tmpPath, xmlContent, 'utf8');
  fs.renameSync(tmpPath, finalPath);

  const created = await prisma.changeFile.create({
    data: {
      changeId,
      storeId,
      status: 'PENDING',
      createdAt: now,
      filename,
      items: {
        create: items.map((it, idx) => ({
          action: it.action,
          itemCode: it.itemCode,
          variant: it.variant,
          description: it.description ?? previews[idx]?.description ?? null,
          departmentCode: it.departmentCode ?? null,
          taxGroup: it.taxGroup ?? null,
          minAge: it.minAge ?? null,
          unit: it.unit ?? null,
          containers: it.containers ?? null,
          oldPrice: previews[idx]?.oldPrice ? toDecimal(previews[idx].oldPrice!) : null,
          newPrice: it.newPrice ? toDecimal(it.newPrice) : null,
          result: 'PENDING',
        })),
      },
    },
    include: { items: true },
  });

  return created;
}
