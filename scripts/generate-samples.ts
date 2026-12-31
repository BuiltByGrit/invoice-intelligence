/** Regenerates public/samples from samples/definitions.ts. PNG and JPG need poppler and ImageMagick. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import { SAMPLES, type Sample } from '../samples/definitions';
import { formatMoney } from '../shared/money';

const OUT = 'public/samples';
const INK = rgb(0.07, 0.08, 0.11);
const GREY = rgb(0.38, 0.41, 0.47);
const RULE = rgb(0.82, 0.84, 0.87);
const ACCENT = { classic: rgb(0.13, 0.27, 0.5), modern: rgb(0.1, 0.42, 0.4), plain: INK };

const LABELS = {
  en: { title: 'INVOICE', number: 'Invoice no.', date: 'Invoice date', due: 'Due date', po: 'Purchase order', bill: 'Bill to', item: 'Description', qty: 'Qty', price: 'Unit price', amount: 'Amount', sub: 'Subtotal', discount: 'Discount (10%)', ship: 'Shipping', total: 'Total due', notice: 'Synthetic sample for software testing. Not a real invoice.' },
  fr: { title: 'FACTURE', number: 'Facture no', date: 'Date de facture', due: "Date d'échéance", po: 'Bon de commande', bill: 'Facturé à', item: 'Description', qty: 'Qté', price: 'Prix unitaire', amount: 'Montant', sub: 'Sous-total', discount: 'Rabais', ship: 'Livraison', total: 'Total à payer', notice: 'Exemple fictif pour essais logiciels. Pas une vraie facture.' },
};
const FRENCH_TAX: Record<string, string> = { GST: 'TPS', QST: 'TVQ', HST: 'TVH' };

async function render(sample: Sample): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fixed = new Date('2026-09-01T00:00:00Z');
  pdf.setCreationDate(fixed);
  pdf.setModificationDate(fixed);
  pdf.setTitle('Synthetic sample invoice');
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.addPage([612, 792]);
  const d = sample.truth.data;
  const fr = sample.language === 'fr';
  const t = LABELS[fr ? 'fr' : 'en'];
  const accent = ACCENT[sample.layout];
  const modern = sample.layout === 'modern';

  const write = (s: string, x: number, y: number, size = 9.5, font: PDFFont = regular, color = INK) => page.drawText(s, { x, y, size, font, color });
  const right = (s: string, x: number, y: number, size = 9.5, font: PDFFont = regular, color = INK) => write(s, x - font.widthOfTextAtSize(s, size), y, size, font, color);
  const rule = (y: number, color = RULE, thickness = 0.8) => page.drawLine({ start: { x: 48, y }, end: { x: 564, y }, thickness, color });
  const money = (v: string) => (fr ? `${v.replace('.', ',').replace(/\B(?=(\d{3})+(?=,))/g, ' ')} $` : formatMoney(v));
  const count = (v: string) => (fr ? v.replace(/\B(?=(\d{3})+$)/g, ' ') : v);

  if (sample.layout === 'classic') page.drawRectangle({ x: 0, y: 776, width: 612, height: 16, color: accent });
  if (modern) page.drawRectangle({ x: 0, y: 0, width: 14, height: 792, color: accent });

  // Vendor and title swap sides between layouts, so extraction cannot rely on position.
  const vendorX = modern ? 330 : 48;
  if (d.vendorName) write(d.vendorName, vendorX, 730, 14, bold, accent);
  if (d.vendorAddress) write(d.vendorAddress, vendorX, 714, 9.5, regular, GREY);
  if (modern) write(t.title, 48, 724, 26, bold);
  else right(t.title, 564, 724, 26, bold);

  const facts: [string, string | null][] = [[t.number, d.invoiceNumber], [t.date, d.invoiceDate], [t.due, d.dueDate], [t.po, d.poNumber]];
  let fy = 668;
  for (const [label, value] of facts) {
    if (!value) continue;
    const x = modern ? 48 : 384;
    write(label, x, fy, 9.5, regular, GREY);
    if (modern) write(value, 140, fy, 9.5, bold);
    else right(value, 564, fy, 9.5, bold);
    fy -= 16;
  }
  const billX = modern ? 330 : 48;
  write(t.bill, billX, 668, 9.5, regular, GREY);
  const [buyer = '', ...address] = sample.billTo.split(', ');
  write(buyer, billX, 652, 9.5, bold);
  write(address.join(', '), billX, 638, 9.5);

  let y = 580;
  if (sample.layout === 'classic') page.drawRectangle({ x: 48, y: y - 7, width: 516, height: 22, color: accent });
  const head = sample.layout === 'classic' ? rgb(1, 1, 1) : GREY;
  write(t.item, 56, y, 9, bold, head);
  right(t.qty, 368, y, 9, bold, head);
  right(t.price, 462, y, 9, bold, head);
  right(t.amount, 556, y, 9, bold, head);
  if (sample.layout !== 'classic') rule(y - 8, accent, 1.2);
  y -= 26;
  for (const l of d.lineItems) {
    write(l.description!, 56, y);
    right(count(l.quantity!), 368, y);
    right(money(l.unitPrice!), 462, y);
    right(money(l.total!), 556, y);
    if (sample.layout !== 'plain') rule(y - 7);
    y -= 21;
  }

  y -= 12;
  const sum = (label: string, value: string, strong = false) => {
    write(label, 372, y, strong ? 11 : 9.5, strong ? bold : regular, strong ? INK : GREY);
    right(value, 556, y, strong ? 11 : 9.5, strong ? bold : regular);
    y -= strong ? 24 : 17;
  };
  sum(t.sub, money(d.subtotal!));
  if (d.discount) sum(t.discount, `-${money(d.discount)}`);
  if (d.shipping) sum(t.ship, money(d.shipping));
  for (const x of d.taxes) sum(`${fr ? FRENCH_TAX[x.type] : x.type} ${fr ? x.ratePercent!.replace('.', ',') : x.ratePercent}%`, money(x.amount!));
  page.drawLine({ start: { x: 372, y: y + 8 }, end: { x: 564, y: y + 8 }, thickness: 1, color: accent });
  y -= 8;
  sum(`${t.total} (${d.currency})`, money(d.total!), true);

  y = Math.min(y - 12, 170);
  if (d.taxNote) write(d.taxNote, 48, y, 9.5);
  if (sample.footnote) wrap(page, sample.footnote, 48, y - (d.taxNote ? 18 : 0), 516, regular);
  write(t.notice, 48, 40, 8, regular, GREY);
  return pdf.save({ useObjectStreams: false });
}

function wrap(page: PDFPage, text: string, x: number, y: number, width: number, font: PDFFont) {
  let current = '';
  for (const word of [...text.split(' '), null]) {
    const candidate = word == null ? null : `${current} ${word}`.trim();
    if (candidate == null || font.widthOfTextAtSize(candidate, 9.5) > width) {
      page.drawText(current, { x, y, size: 9.5, font, color: INK });
      y -= 14;
      current = word ?? '';
    } else current = candidate;
  }
}

mkdirSync(OUT, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'samples-'));
for (const sample of SAMPLES) {
  const target = join(OUT, sample.file);
  if (sample.copyOf) {
    copyFileSync(join(OUT, SAMPLES.find((s) => s.id === sample.copyOf)!.file), target);
    continue;
  }
  const bytes = await render(sample);
  if (sample.file.endsWith('.pdf')) {
    writeFileSync(target, bytes);
    continue;
  }
  const pdf = join(temp, 'page.pdf');
  writeFileSync(pdf, bytes);
  execFileSync('pdftoppm', ['-png', '-singlefile', '-r', '130', pdf, join(temp, 'page')]);
  const png = join(temp, 'page.png');
  if (sample.file.endsWith('.png')) execFileSync('convert', [png, '-strip', '-colors', '64', `PNG8:${target}`]);
  // Slight skew, blur and compression stand in for a real scan.
  else execFileSync('convert', [png, '-strip', '-background', 'white', '-rotate', '0.7', '-blur', '0x0.5', '-colorspace', 'Gray', '-quality', '68', target]);
}
rmSync(temp, { recursive: true });
// Lets the browser demonstration recognise a sample by content, whatever it is called.
const hashes = Object.fromEntries(SAMPLES.map((s) => [s.id, createHash('sha256').update(readFileSync(join(OUT, s.file))).digest('hex')]));
writeFileSync('samples/hashes.json', `${JSON.stringify(hashes, null, 2)}\n`);
console.log(`Generated ${SAMPLES.length} sample invoices in ${OUT}`);
