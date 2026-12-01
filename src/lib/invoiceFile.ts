import * as FileSystem from 'expo-file-system/legacy';
import * as Linking from 'expo-linking';
import * as Sharing from 'expo-sharing';
import { api } from '../api';

type SaleItem = {
  medicine_name?: string;
  qty?: number;
  mrp?: number;
  line_total?: number;
  batch_no?: string;
};

type SaleBill = {
  invoice_no?: string;
  sale_date?: string;
  customer_name?: string;
  customer_phone?: string;
  subtotal?: number;
  discount?: number;
  tax_amount?: number;
  total?: number;
  paid?: number;
  payment_method?: string;
  status?: string;
};

type ShopSettings = Record<string, string>;

function pdfText(value: string, max = 80) {
  return value
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function rs(n: number) {
  return `Rs ${Number(n || 0).toFixed(2)}`;
}

function money(n: number) {
  return Number(n || 0).toFixed(2);
}

function niceDate(value?: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  if (!match) return value || '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(match[3])} ${months[Number(match[2]) - 1]} ${match[1]}`;
}

function loadBill(saleId: number) {
  const data = api.sales.get(saleId);
  const sale = data.sale as SaleBill | null;
  if (!sale) throw new Error('Sale not found');
  const settings = (data.settings || {}) as ShopSettings;
  const items = (data.items || []) as SaleItem[];
  return { sale, settings, items, invoiceNo: String(sale.invoice_no || saleId) };
}

function messageLines(saleId: number) {
  const { sale, settings, items } = loadBill(saleId);
  const lines = [
    settings.shop_name || 'Medical store',
    settings.shop_address || '',
    settings.shop_phone ? `Phone ${settings.shop_phone}` : '',
    `Invoice ${sale.invoice_no || ''}`,
    `Date ${niceDate(sale.sale_date)}`,
    `Customer ${sale.customer_name || 'Walk-in'}`,
    sale.customer_phone ? `Phone ${sale.customer_phone}` : '',
    sale.status === 'voided' ? 'Status VOIDED' : '',
  ];
  items.forEach((item, index) => {
    const batch = item.batch_no ? ` batch ${item.batch_no}` : '';
    lines.push(
      `${index + 1}. ${item.medicine_name || 'Medicine'}${batch}  x${item.qty}  ${rs(Number(item.line_total))}`
    );
  });
  lines.push(`Subtotal ${rs(Number(sale.subtotal))}`);
  lines.push(`Discount ${rs(Number(sale.discount))}`);
  lines.push(`Tax ${rs(Number(sale.tax_amount))}`);
  lines.push(`Total ${rs(Number(sale.total))}`);
  lines.push(`Paid ${rs(Number(sale.paid))} ${sale.payment_method || ''}`.trim());
  const due = Math.max(0, Number(sale.total) - Number(sale.paid));
  if (due > 0.009) lines.push(`Due ${rs(due)}`);
  return lines.filter((line) => line !== '');
}

function drawPdf(commands: string) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>',
    `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}

function buildInvoicePdf(saleId: number) {
  const { sale, settings, items } = loadBill(saleId);
  const shop = settings.shop_name || 'Medical store';
  const taxable = Math.max(0, Number(sale.subtotal) - Number(sale.discount));
  const taxPct = taxable > 0 ? Math.round((Number(sale.tax_amount) / taxable) * 1000) / 10 : 0;
  const due = Math.max(0, Number(sale.total) - Number(sale.paid));
  const method = (sale.payment_method || 'cash').replace(/\b\w/g, (c) => c.toUpperCase());
  const rows = items.slice(0, 12);
  const ops: string[] = [];

  const text = (value: string, x: number, y: number, size: number, bold = false, max = 48) => {
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${pdfText(value, max)}) Tj ET`);
  };
  const right = (value: string, edge: number, y: number, size: number, bold = false) => {
    const raw = value.replace(/[^\x20-\x7E]/g, ' ').trim().slice(0, 24);
    text(raw, edge - raw.length * size * 0.5, y, size, bold, 24);
  };
  const fill = (x: number, y: number, w: number, h: number) => {
    ops.push(`0.93 g ${x} ${y} ${w} ${h} re f 0 g`);
  };
  const box = (x: number, y: number, w: number, h: number) => {
    ops.push(`0.55 G 0.6 w ${x} ${y} ${w} ${h} re S 0 G`);
  };
  const line = (x1: number, y1: number, x2: number, y2: number) => {
    ops.push(`0.55 G 0.8 w ${x1} ${y1} m ${x2} ${y2} l S 0 G`);
  };

  const left = 36;
  const rightEdge = 559;
  const width = rightEdge - left;

  text(shop, left, 792, 18, true, 28);
  text(settings.shop_address || '', left, 772, 10, false, 42);
  const contact = [settings.shop_phone ? `Phone: ${settings.shop_phone}` : '', settings.shop_gstin ? `GSTIN: ${settings.shop_gstin}` : '']
    .filter(Boolean)
    .join('   ');
  text(contact, left, 758, 10, false, 42);
  line(300, 748, 300, 804);
  text(sale.status === 'voided' ? 'VOIDED' : 'Invoice', 324, 790, 20, true, 16);
  fill(324, 748, 235, 32);
  box(324, 748, 235, 32);
  line(430, 748, 430, 780);
  line(324, 764, 559, 764);
  text('Invoice No.', 330, 768, 9, false, 16);
  text('Invoice Date', 330, 752, 9, false, 16);
  text(String(sale.invoice_no || ''), 436, 768, 9, true, 22);
  text(niceDate(sale.sale_date), 436, 752, 9, true, 22);

  line(left, 734, rightEdge, 734);

  fill(left, 688, 250, 18);
  box(left, 640, 250, 66);
  text('Bill To (Customer)', left + 8, 693, 10, true, 28);
  text(`Name    :  ${sale.customer_name || 'Walk-in'}`, left + 8, 670, 11, true, 32);
  text(`Phone   :  ${sale.customer_phone || '-'}`, left + 8, 652, 10, false, 32);

  const tableTop = 618;
  const rowH = 22;
  const cols = [left, 78, 300, 360, 450, rightEdge];
  const tableH = rowH * (rows.length + 1);
  fill(left, tableTop - rowH, width, rowH);
  box(left, tableTop - tableH, width, tableH);
  for (let i = 1; i < cols.length - 1; i += 1) line(cols[i], tableTop - tableH, cols[i], tableTop);
  for (let r = 1; r <= rows.length; r += 1) line(left, tableTop - rowH * r, rightEdge, tableTop - rowH * r);
  const heads = ['Sr. No.', 'Description', 'Qty', 'Unit Price (Rs)', 'Amount (Rs)'];
  heads.forEach((label, index) => {
    text(label, cols[index] + (index === 0 ? 8 : 6), tableTop - 15, 9, true, 18);
  });
  rows.forEach((item, index) => {
    const y = tableTop - rowH * (index + 1) - 15;
    const batch = item.batch_no ? `  Batch ${item.batch_no}` : '';
    text(String(index + 1), cols[0] + 14, y, 10, false, 4);
    text(`${item.medicine_name || 'Medicine'}${batch}`, cols[1] + 6, y, 10, false, 32);
    right(String(item.qty || 0), cols[3] - 8, y, 10);
    right(money(Number(item.mrp)), cols[4] - 8, y, 10);
    right(money(Number(item.line_total)), rightEdge - 8, y, 10);
  });

  const below = tableTop - tableH - 18;
  fill(left, below - 18, 230, 18);
  box(left, below - 64, 230, 64);
  text('Payment Details', left + 8, below - 13, 10, true, 24);
  text(`Payment Mode   :  ${method}`, left + 8, below - 36, 10, false, 28);
  text(`Paid Amount    :  ${rs(Number(sale.paid))}`, left + 8, below - 52, 10, false, 28);

  const totals: Array<[string, string, boolean]> = [
    ['Subtotal', rs(Number(sale.subtotal)), false],
    ['Discount', rs(Number(sale.discount)), false],
    [`Tax${taxPct ? ` (${taxPct}%)` : ''}`, rs(Number(sale.tax_amount)), false],
  ];
  if (due > 0.009) totals.push(['Due', rs(due), false]);
  totals.push(['Total Amount', rs(Number(sale.total)), true]);
  const totalTop = below;
  const totalH = 20 * totals.length;
  totals.forEach((row, index) => {
    const y = totalTop - 20 * index;
    if (row[2]) fill(330, y - 20, 229, 20);
  });
  box(330, totalTop - totalH, 229, totalH);
  line(450, totalTop - totalH, 450, totalTop);
  totals.forEach((row, index) => {
    const y = totalTop - 20 * index;
    if (index > 0) line(330, y, 559, y);
    text(row[0], 338, y - 14, 10, row[2], 18);
    right(row[1], 551, y - 14, 10, row[2]);
  });

  const foot = Math.min(below - 64, totalTop - totalH) - 36;
  line(left, foot, rightEdge, foot);
  text('Thank you for your purchase!', left, foot - 36, 12, false, 40);
  line(360, foot - 8, 360, foot - 70);
  line(400, foot - 48, 540, foot - 48);
  text('Authorized Signatory', 418, foot - 62, 9, false, 24);

  return { invoiceNo: String(sale.invoice_no || saleId), pdf: drawPdf(ops.join('\n')) };
}

function messagePhone(phone: string) {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export async function sendSaleInvoice(saleId: number, channel: 'whatsapp' | 'sms') {
  const data = api.sales.get(saleId);
  const sale = data.sale as { customer_phone?: string } | null;
  const digits = messagePhone(sale?.customer_phone || '');
  if (digits.length < 10) {
    throw new Error('This customer has no phone number. Add a phone on the bill, then send again.');
  }
  const text = messageLines(saleId).join('\n');
  const url =
    channel === 'whatsapp'
      ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
      : `sms:${digits}?body=${encodeURIComponent(text)}`;
  await Linking.openURL(url);
}

export async function shareSaleInvoice(saleId: number, mode: 'save' | 'print' = 'save') {
  const { invoiceNo, pdf } = buildInvoicePdf(saleId);
  const available = await Sharing.isAvailableAsync();
  if (!available) throw new Error('This device cannot share or save files.');
  const root = FileSystem.cacheDirectory || FileSystem.documentDirectory || '';
  const safeName = invoiceNo.replace(/[^\w.-]+/g, '_');
  const path = `${root}${safeName}.pdf`;
  await FileSystem.writeAsStringAsync(path, pdf, {
    encoding: FileSystem.EncodingType.UTF8,
  });
  await Sharing.shareAsync(path, {
    mimeType: 'application/pdf',
    UTI: 'com.adobe.pdf',
    dialogTitle: mode === 'print' ? 'Print invoice' : 'Save invoice',
  });
}
