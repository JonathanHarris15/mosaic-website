/**
 * Draws one Year-end statement as a PDF (MOS-34).
 *
 * The letter itself is StatementCore's: this only lays its blocks on Letter
 * paper the way the treasurer's Word letters looked. Times, 12 point, one-
 * inch side margins; the church's logo, if it has one, top left; the gifts as a
 * centered list of date and amount (and fund, when any gift is outside
 * General) with the total under them. A long list runs onto a second page.
 *
 * The standard PDF fonts only know Western European letters, so a character
 * they can't draw is written without its accent, or as "?", rather than
 * failing the whole run.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const {PDFDocument, StandardFonts, rgb} = require("pdf-lib");

const PAGE = {width: 612, height: 792};
const MARGIN = 72;
// Top and bottom: a little less than the sides, so a year of monthly gifts
// still fits on one page.
const EDGE = 54;
const SIZE = 12;
const LEADING = 14.5;
const PARAGRAPH_GAP = 12;
const LOGO_HEIGHT = 62;
const INK = rgb(0.1, 0.1, 0.12);

/**
 * @param {*} font a pdf-lib font
 * @return {Function} given text, the text the font can draw
 */
function drawable(font) {
  const known = new Set(font.getCharacterSet());
  return (/** @type {string} */ text) => Array.from(String(text), (ch) => {
    if (known.has(/** @type {number} */ (ch.codePointAt(0)))) return ch;
    const plain = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (plain && Array.from(plain).every((c) =>
      known.has(/** @type {number} */ (c.codePointAt(0))))) return plain;
    if (/[‘’]/.test(ch)) return "'";
    if (/[“”]/.test(ch)) return "\"";
    return "?";
  }).join("");
}

/**
 * Break one line of text into lines that fit the width.
 * @param {string} text
 * @param {*} font
 * @param {number} width
 * @return {string[]}
 */
function wrap(text, font, width) {
  if (!text.trim()) return [""];
  const words = text.split(/\s+/).filter(Boolean);
  /** @type {string[]} */
  const out = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && font.widthOfTextAtSize(next, SIZE) > width) {
      out.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out;
}

/**
 * Draw a statement.
 * @param {Array<*>} blocks StatementCore.letter's blocks
 * @param {*} [opts] logo: {bytes, type} or none; title: the PDF's title
 * @return {Promise<Uint8Array>} the PDF
 */
async function drawStatement(blocks, opts) {
  const o = opts || {};
  const doc = await PDFDocument.create();
  doc.setTitle(o.title || "Giving statement");
  doc.setProducer("Mosaic Manager");
  doc.setCreator("Mosaic Manager");
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const clean = drawable(font);
  const textWidth = PAGE.width - 2 * MARGIN;

  let page = doc.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - EDGE;

  if (o.logo && o.logo.bytes) {
    const image = o.logo.type === "image/jpeg" ?
      await doc.embedJpg(o.logo.bytes) : await doc.embedPng(o.logo.bytes);
    const scale = LOGO_HEIGHT / image.height;
    const w = Math.min(image.width * scale, textWidth);
    const h = image.height * (w / image.width);
    page.drawImage(image, {x: MARGIN, y: y - h, width: w, height: h});
    y -= h + 12;
  }

  /**
   * Start a new page when fewer than `need` points are left.
   * @param {number} need
   */
  const room = (need) => {
    if (y - need >= EDGE) return;
    page = doc.addPage([PAGE.width, PAGE.height]);
    y = PAGE.height - EDGE;
  };
  /**
   * @param {string} text
   * @param {number} x
   * @param {*} [f]
   */
  const put = (text, x, f) => {
    page.drawText(text, {x, y: y - SIZE, size: SIZE, font: f || font,
      color: INK});
  };

  blocks.forEach((block, i) => {
    if (i > 0) y -= PARAGRAPH_GAP;
    if (block.kind === "text") {
      for (const raw of block.lines) {
        for (const line of wrap(clean(raw), font, textWidth)) {
          room(LEADING);
          put(line, MARGIN);
          y -= LEADING;
        }
      }
      return;
    }
    // The gift list: date, amount right-aligned, and fund when shown.
    const rows = block.rows.map((/** @type {*} */ r) => ({
      date: clean(r.date), amount: clean(r.amount), fund: clean(r.fund)}));
    const total = clean(block.total);
    const gap = 24;
    const dateW = Math.max(0, ...rows.map((/** @type {*} */ r) =>
      font.widthOfTextAtSize(r.date, SIZE)));
    const amountW = Math.max(bold.widthOfTextAtSize(total, SIZE),
        ...rows.map((/** @type {*} */ r) =>
          font.widthOfTextAtSize(r.amount, SIZE)));
    const fundW = block.showFund ? Math.max(0, ...rows.map(
        (/** @type {*} */ r) => font.widthOfTextAtSize(r.fund, SIZE))) : 0;
    const tableW = dateW + gap + amountW + (block.showFund ? gap + fundW : 0);
    const left = MARGIN + Math.max(0, (textWidth - tableW) / 2);
    const amountRight = left + dateW + gap + amountW;
    for (const r of rows) {
      room(LEADING);
      put(r.date, left);
      put(r.amount, amountRight - font.widthOfTextAtSize(r.amount, SIZE));
      if (block.showFund) put(r.fund, amountRight + gap);
      y -= LEADING;
    }
    room(LEADING + 6);
    page.drawLine({
      start: {x: left, y: y - 2},
      end: {x: amountRight, y: y - 2},
      thickness: 0.6, color: INK,
    });
    y -= 5;
    put("Total", left, bold);
    put(total, amountRight - bold.widthOfTextAtSize(total, SIZE), bold);
    y -= LEADING;
  });

  return doc.save();
}

module.exports = {drawStatement};
