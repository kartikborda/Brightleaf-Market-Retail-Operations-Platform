import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { Router } from 'express';
import { prisma } from '../db/client.js';
import {
  calculateMarginPercent,
  calculateUnitCost,
  processUploadedInvoice,
  suggestSellingPrice,
  validateInvoiceArithmetic,
} from '../invoices/invoiceService.js';
import { formatMoney, toDecimal } from '../lib/money.js';
import { parseBusinessDate } from '../lib/dates.js';

const UPLOADS_DIR = path.resolve(
  process.cwd(),
  process.env.UPLOADS_DIR ?? '../../runtime/uploads'
);
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const upload = multer({
  dest: UPLOADS_DIR,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['.pdf', '.jpg', '.jpeg', '.png'].includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF, JPG, and PNG invoice files are supported.'));
    }
  },
});

export const invoiceRouter = Router();

invoiceRouter.get('/invoices', async (_req, res) => {
  const list = await prisma.invoice.findMany({
    orderBy: { uploadedAt: 'desc' },
    include: { lines: { orderBy: { lineNo: 'asc' } } },
  });
  res.json(list);
});

invoiceRouter.get('/invoices/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid invoice ID' });
    return;
  }
  const invoice = await prisma.invoice.findUnique({
    where: { id },
    include: { lines: { orderBy: { lineNo: 'asc' } } },
  });
  if (!invoice) {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }

  const arithmetic = validateInvoiceArithmetic({
    supplierName: invoice.supplierName ?? '',
    invoiceNumber: invoice.invoiceNumber ?? '',
    invoiceDate: invoice.invoiceDate ? invoice.invoiceDate.toISOString().slice(0, 10) : '2026-10-01',
    fees: invoice.fees.toString(),
    discounts: invoice.discounts.toString(),
    invoiceTotal: invoice.invoiceTotal.toString(),
    lines: invoice.lines.map((l) => ({
      lineNo: l.lineNo,
      itemCode: l.extractedItemCode,
      description: l.extractedDescription,
      caseQuantity: l.caseQuantity.toString(),
      unitsPerCase: l.unitsPerCase,
      caseCost: l.caseCost.toString(),
      lineTotal: l.lineTotal.toString(),
    })),
  });

  res.json({ invoice, arithmetic });
});

invoiceRouter.post('/invoices/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No invoice file uploaded' });
      return;
    }
    const ext = path.extname(req.file.originalname).toLowerCase();
    const finalPath = `${req.file.path}${ext}`;
    fs.renameSync(req.file.path, finalPath);

    const result = await processUploadedInvoice(prisma, req.file.originalname, finalPath);
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

invoiceRouter.put('/invoices/:id/review', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { supplierName, invoiceNumber, invoiceDate, fees, discounts, invoiceTotal, approve, lines } =
      req.body as {
        supplierName: string;
        invoiceNumber: string;
        invoiceDate: string;
        fees: string;
        discounts: string;
        invoiceTotal: string;
        approve?: boolean;
        lines: Array<{
          id: number;
          extractedDescription: string;
          caseQuantity: string;
          unitsPerCase: number;
          caseCost: string;
          lineTotal: string;
          matchedItemCode?: string | null;
          matchedVariant?: string | null;
        }>;
      };

    const catalog = await prisma.priceListItem.findMany({ where: { storeId: 'BL01' } });
    const catalogMap = new Map(catalog.map((c) => [`${c.itemCode}:${c.variant}`, c]));

    const updated = await prisma.$transaction(async (tx) => {
      for (const l of lines) {
        const qty = toDecimal(l.caseQuantity);
        const cost = toDecimal(l.caseCost);
        const lineTot = toDecimal(l.lineTotal);
        const unitCost = calculateUnitCost(cost, l.unitsPerCase);

        const key =
          l.matchedItemCode && l.matchedVariant
            ? `${l.matchedItemCode}:${l.matchedVariant}`
            : null;
        const catalogItem = key ? catalogMap.get(key) : undefined;
        const sellingPrice = catalogItem ? toDecimal(catalogItem.price.toString()) : null;
        const marginPercent = sellingPrice ? calculateMarginPercent(sellingPrice, unitCost) : null;

        await tx.invoiceLine.update({
          where: { id: l.id },
          data: {
            extractedDescription: l.extractedDescription,
            caseQuantity: qty,
            unitsPerCase: l.unitsPerCase,
            caseCost: cost,
            lineTotal: lineTot,
            unitCost,
            matchedItemCode: l.matchedItemCode ?? null,
            matchedVariant: l.matchedVariant ?? null,
            matchStatus: catalogItem ? 'CONFIRMED' : 'NEW_ITEM',
            sellingPrice,
            marginPercent,
          },
        });
      }

      return tx.invoice.update({
        where: { id },
        data: {
          supplierName,
          invoiceNumber,
          invoiceDate: parseBusinessDate(invoiceDate),
          fees: toDecimal(fees ?? '0'),
          discounts: toDecimal(discounts ?? '0'),
          invoiceTotal: toDecimal(invoiceTotal),
          status: approve ? 'APPROVED' : 'DRAFT',
          approvedAt: approve ? new Date() : undefined,
        },
        include: { lines: { orderBy: { lineNo: 'asc' } } },
      });
    });

    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

invoiceRouter.post('/invoices/suggest-price', (req, res) => {
  try {
    const { unitCost, targetMarginPercent } = req.body as {
      unitCost: string;
      targetMarginPercent: string;
    };
    const suggested = suggestSellingPrice(toDecimal(unitCost), toDecimal(targetMarginPercent));
    res.json({ suggestedPrice: formatMoney(suggested) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
