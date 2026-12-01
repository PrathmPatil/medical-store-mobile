import * as FileSystem from 'expo-file-system/legacy';
import { dbAll, dbGet, dbRun, getDb, getServiceDb } from '../db';
import { requirePurchaseAccess } from '../auth/session';
import {
  assertInvoiceScanPath,
  extractInvoiceFromImage,
  ensureInvoiceScansDir,
  parseInvoiceOcrExtract,
  type InvoiceOcrExtract,
  type InvoiceOcrLine,
} from '../cloud/invoiceOcr';
import { decryptSecret } from '../lib/crypto';
import {
  getSetting,
  nextDocNo,
  today,
  withTransaction,
  writeAudit,
  writeStockLedger,
} from './helpers';

export async function savePickedImage(
  uri: string,
  source: 'camera' | 'file' | 'share' = 'file'
): Promise<{ image_path: string; source: typeof source }> {
  requirePurchaseAccess();
  const dir = await ensureInvoiceScansDir();
  const ext = uri.toLowerCase().includes('.png')
    ? '.png'
    : uri.toLowerCase().includes('.webp')
      ? '.webp'
      : '.jpg';
  const dest = `${dir}${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`;
  await FileSystem.copyAsync({ from: uri, to: dest });
  return { image_path: dest, source };
}

export async function extract(payload: {
  image_path: string;
  source?: 'camera' | 'file' | 'share';
}) {
  const user = requirePurchaseAccess();
  let safePath: string;
  try {
    safePath = assertInvoiceScanPath(String(payload?.image_path || ''));
  } catch (err) {
    return {
      ok: false as const,
      error: err instanceof Error ? err.message : 'Invalid image path',
    };
  }
  const info = await FileSystem.getInfoAsync(safePath);
  if (!info.exists) return { ok: false as const, error: 'Image not found' };

  try {
    const { extract: draft, rawText, skipped } = await extractInvoiceFromImage(safePath, {
      ocr_api_base_url: getSetting('ocr_api_base_url', 'https://api.openai.com/v1'),
      ocr_api_key: decryptSecret(getSetting('ocr_api_key', '')),
      ocr_model: getSetting('ocr_model', 'gpt-4o-mini'),
    });
    const row = dbRun(
      getDb(),
      `INSERT INTO invoice_scans
       (image_path, source, raw_ocr_text, extracted_json, status, created_by)
       VALUES (?, ?, ?, ?, 'draft', ?)`,
      [
        safePath,
        payload.source || 'file',
        rawText || null,
        JSON.stringify(draft),
        user.id,
      ]
    );
    return {
      ok: true as const,
      id: row.lastInsertRowId,
      extract: draft,
      skipped,
      image_path: payload.image_path,
    };
  } catch (err) {
    return {
      ok: false as const,
      error: err instanceof Error ? err.message : 'OCR failed',
    };
  }
}

export function list() {
  requirePurchaseAccess();
  return dbAll(
    getDb(),
    `SELECT id, image_path, source, status, purchase_id, created_by, created_at
     FROM invoice_scans ORDER BY id DESC LIMIT 100`
  );
}

export function get(id: number) {
  requirePurchaseAccess();
  const row = dbGet<{
    id: number;
    image_path: string;
    source: string;
    raw_ocr_text: string | null;
    extracted_json: string | null;
    status: string;
    purchase_id: number | null;
    created_by: number | null;
    created_at: string;
  }>(getDb(), `SELECT * FROM invoice_scans WHERE id = ?`, [id]);
  if (!row) return null;
  let extractDraft: InvoiceOcrExtract = { dealer_name: '', lines: [] };
  try {
    extractDraft = parseInvoiceOcrExtract(JSON.parse(row.extracted_json || '{}'));
  } catch {
    /* empty */
  }
  return { ...row, extract: extractDraft };
}

export function startManual() {
  const user = requirePurchaseAccess();
  const draft = { dealer_name: '', invoice_no: '', invoice_date: '', lines: [] };
  const row = dbRun(
    getDb(),
    `INSERT INTO invoice_scans
     (image_path, source, extracted_json, status, created_by)
     VALUES (?, 'file', ?, 'draft', ?)`,
    ['manual', JSON.stringify(draft), user.id]
  );
  return { ok: true as const, id: Number(row.lastInsertRowId) };
}

export function discard(id: number) {
  requirePurchaseAccess();
  dbRun(
    getDb(),
    `UPDATE invoice_scans SET status = 'discarded' WHERE id = ? AND status = 'draft'`,
    [id]
  );
  return { ok: true as const };
}

export function confirm(payload: {
  scan_id: number;
  dealer_name: string;
  invoice_no?: string;
  invoice_date?: string;
  tax_percent?: number;
  paid?: number;
  notes?: string;
  lines: Array<
    InvoiceOcrLine & {
      medicine_id?: number | null;
    }
  >;
}) {
  const user = requirePurchaseAccess();
  const scan = dbGet<{ id: number; status: string }>(
    getDb(),
    `SELECT id, status FROM invoice_scans WHERE id = ?`,
    [payload.scan_id]
  );
  if (!scan) return { ok: false as const, error: 'Scan not found' };
  if (scan.status === 'confirmed') {
    return { ok: false as const, error: 'Scan already confirmed' };
  }

  const dealer = (payload.dealer_name || '').trim();
  if (!dealer) return { ok: false as const, error: 'Dealer / supplier name is required' };
  const lines = payload.lines || [];
  if (!lines.length) return { ok: false as const, error: 'Add at least one line' };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.medicine_name?.trim()) {
      return { ok: false as const, error: `Line ${i + 1}: medicine name required` };
    }
    if (!(Number(line.qty) > 0)) {
      return { ok: false as const, error: `Line ${i + 1}: qty required` };
    }
    if (line.purchase_price == null || !Number.isFinite(Number(line.purchase_price)) || Number(line.purchase_price) < 0) {
      return { ok: false as const, error: `Line ${i + 1}: purchase price required` };
    }
  }

  let result: { id: number; invoice_no: string; supplier_id: number } | null = null;

  try {
    withTransaction(() => {
      let supplier = dbGet<{ id: number }>(
        getDb(),
        `SELECT id FROM suppliers WHERE active = 1 AND lower(name) = lower(?)`,
        [dealer]
      );
      if (!supplier) {
        const s = dbRun(getDb(), `INSERT INTO suppliers (name) VALUES (?)`, [dealer]);
        dbRun(
          getServiceDb(),
          `INSERT INTO parties (org_type, name, local_supplier_id, active) VALUES ('supplier', ?, ?, 1)`,
          [dealer, s.lastInsertRowId]
        );
        supplier = { id: s.lastInsertRowId };
      }

      const purchaseItems: Array<{
        medicine_id: number;
        batch_no: string;
        expiry_date: string;
        qty: number;
        purchase_price: number;
        mrp: number;
      }> = [];

      for (const line of lines) {
        const name = line.medicine_name.trim();
        let medicineId = line.medicine_id ? Number(line.medicine_id) : 0;
        if (medicineId) {
          const exists = dbGet(getDb(), `SELECT id FROM medicines WHERE id = ? AND active = 1`, [
            medicineId,
          ]);
          if (!exists) medicineId = 0;
        }
        if (!medicineId) {
          const exact = dbGet<{ id: number }>(
            getDb(),
            `SELECT id FROM medicines WHERE active = 1 AND lower(name) = lower(?) LIMIT 1`,
            [name]
          );
          if (exact) {
            medicineId = exact.id;
          } else {
            const fuzzy = dbGet<{ id: number }>(
              getDb(),
              `SELECT id FROM medicines WHERE active = 1 AND lower(name) LIKE lower(?) ORDER BY length(name) LIMIT 1`,
              [`%${name}%`]
            );
            if (fuzzy && name.length >= 3) {
              medicineId = fuzzy.id;
            } else {
              const m = dbRun(
                getDb(),
                `INSERT INTO medicines (name, reorder_level, unit) VALUES (?, 10, 'strip')`,
                [name]
              );
              medicineId = m.lastInsertRowId;
            }
          }
        }

        const qty = Number(line.qty);
        const purchase_price = Number(line.purchase_price);
        const mrp = Number(line.mrp ?? purchase_price);
        const batch_no = (line.batch_no || 'NA').trim() || 'NA';
        const expiry_date =
          (line.expiry_date || '').trim() ||
          new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);

        purchaseItems.push({
          medicine_id: medicineId,
          batch_no,
          expiry_date,
          qty,
          purchase_price,
          mrp,
        });
      }

      const tax_percent = Number(payload.tax_percent ?? 0) || 0;
      const paid = Number(payload.paid ?? 0) || 0;
      const purchase_date = (payload.invoice_date || '').trim() || today();
      const invoice_no =
        payload.invoice_no?.trim() || nextDocNo('purchase_prefix', 'purchases', 'invoice_no');

      let subtotal = 0;
      for (const item of purchaseItems) subtotal += item.qty * item.purchase_price;
      const tax_amount = (subtotal * tax_percent) / 100;
      const total = subtotal + tax_amount;

      const info = dbRun(
        getDb(),
        `INSERT INTO purchases (invoice_no, supplier_id, purchase_date, subtotal, tax_amount, total, paid, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          invoice_no,
          supplier.id,
          purchase_date,
          subtotal,
          tax_amount,
          total,
          paid,
          payload.notes ?? `OCR import scan #${payload.scan_id}`,
          user.id,
        ]
      );
      const purchaseId = info.lastInsertRowId;

      for (const item of purchaseItems) {
        const batch = dbGet<{ id: number; qty: number }>(
          getDb(),
          `SELECT id, qty FROM batches WHERE medicine_id = ? AND batch_no = ?`,
          [item.medicine_id, item.batch_no]
        );
        let batchId: number;
        if (batch) {
          dbRun(
            getDb(),
            `UPDATE batches SET qty = qty + ?, expiry_date = ?, mrp = ?, purchase_price = ?, supplier_id = ? WHERE id = ?`,
            [item.qty, item.expiry_date, item.mrp, item.purchase_price, supplier.id, batch.id]
          );
          batchId = batch.id;
        } else {
          const b = dbRun(
            getDb(),
            `INSERT INTO batches (medicine_id, batch_no, expiry_date, mrp, purchase_price, qty, supplier_id)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              item.medicine_id,
              item.batch_no,
              item.expiry_date,
              item.mrp,
              item.purchase_price,
              item.qty,
              supplier.id,
            ]
          );
          batchId = b.lastInsertRowId;
        }
        const lineTotal = item.qty * item.purchase_price;
        dbRun(
          getDb(),
          `INSERT INTO purchase_items
           (purchase_id, medicine_id, batch_id, batch_no, expiry_date, qty, purchase_price, mrp, tax_percent, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            purchaseId,
            item.medicine_id,
            batchId,
            item.batch_no,
            item.expiry_date,
            item.qty,
            item.purchase_price,
            item.mrp,
            tax_percent,
            lineTotal,
          ]
        );
        const after = dbGet<{ qty: number }>(getDb(), `SELECT qty FROM batches WHERE id = ?`, [
          batchId,
        ]);
        writeStockLedger({
          medicine_id: item.medicine_id,
          batch_id: batchId,
          batch_no: item.batch_no,
          movement_type: 'purchase_receipt',
          qty_delta: item.qty,
          qty_after: after?.qty ?? null,
          source_type: 'purchase',
          source_id: purchaseId,
          actor_id: user.id,
        });
      }

      const due = total - paid;
      if (due > 0) {
        dbRun(getDb(), `UPDATE suppliers SET balance = balance + ? WHERE id = ?`, [
          due,
          supplier.id,
        ]);
      }

      const extractDraft: InvoiceOcrExtract = {
        dealer_name: dealer,
        invoice_no: payload.invoice_no,
        invoice_date: payload.invoice_date,
        lines: lines.map((l) => ({
          medicine_name: l.medicine_name,
          batch_no: l.batch_no,
          expiry_date: l.expiry_date,
          qty: Number(l.qty),
          purchase_price: Number(l.purchase_price),
          mrp: l.mrp != null ? Number(l.mrp) : undefined,
          tax_percent: l.tax_percent != null ? Number(l.tax_percent) : undefined,
        })),
      };

      dbRun(
        getDb(),
        `UPDATE invoice_scans SET status = 'confirmed', purchase_id = ?, extracted_json = ? WHERE id = ?`,
        [purchaseId, JSON.stringify(extractDraft), payload.scan_id]
      );

      writeAudit(
        'invoice.scan.import',
        'invoice_scan',
        payload.scan_id,
        `purchase=${invoice_no} id=${purchaseId}`
      );

      result = { id: purchaseId, invoice_no, supplier_id: supplier.id };
    });

    return { ok: true as const, ...result! };
  } catch (err) {
    return {
      ok: false as const,
      error: err instanceof Error ? err.message : 'Confirm failed',
    };
  }
}
