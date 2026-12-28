import pdfParse from "pdf-parse";

export interface ParsedInvoice {
  vendorName: string | null;
  invoiceNumber: string | null;
  issueDate: string | null;
  paymentRef: string | null;
  isCreditNote: boolean;
  amount: number | null;
  vatAmount: number | null;
  currency: string | null;
  dueDate: string | null;
  ocr: string | null;
  bankgiro: string | null;
  plusgiro: string | null;
  iban: string | null;
}

export async function parseInvoicePdf(pdfBuffer: Buffer): Promise<ParsedInvoice> {
  const data = await pdfParse(pdfBuffer);
  const text = data.text;

  return {
    vendorName: extractVendorName(text),
    invoiceNumber: extractInvoiceNumber(text),
    issueDate: extractIssueDate(text),
    paymentRef: paymentRefFromText(text),
    isCreditNote: isCreditNoteText(text),
    amount: extractAmount(text),
    vatAmount: vatFromText(text),
    currency: extractCurrency(text),
    dueDate: extractDueDate(text),
    ocr: extractOcr(text),
    bankgiro: extractBankgiro(text),
    plusgiro: extractPlusgiro(text),
    iban: extractIban(text),
  };
}

/** A document headed "CREDIT NOTE" or "Kreditfaktura". Only a line of its own counts: terms and conditions mention credit notes too. */
function isCreditNoteText(text: string): boolean {
  return /^\s*(?:credit\s*note|kredit\s*nota|kreditfaktura)\s*:?\s*$/im.test(text);
}

/** Amount and currency out of any text – used for receipts that arrive as HTML mail. */
export function amountFromText(text: string): { amount: number | null; currency: string | null } {
  return { amount: extractAmount(text), currency: extractCurrency(text) };
}

// BWS: the line after "Amount" ends with the total – "3.070,96 SEK0,00 SEK0,00 SEK3.070,96 SEK",
// three amounts on invoices with VAT ("221,50 SEK55,38 SEK276,88 SEK"), minus signs on credit notes
const BWS_AMOUNT_LINE = /\bAmount\s*\n\s*((?:-?[\d.,]+\s*SEK\s*){3,4})/i;

// New Wave and its sister company Craft: "Fakt.belopp\n2.595,000,25SEK3.244,00648,75" – amount before VAT and
// rounding, then the currency, the total and the VAT, usually without spaces between them
const NEW_WAVE_TOTAL = /Fakt\.?\s*belopp[\s\S]{0,80}?(?<![A-Z])(SEK|EUR)\s*([\d.]*\d,\d{2})/i;

const swedishNumber = (s: string) => parseFloat(s.replace(/[\s.]/g, "").replace(",", "."));

/** The VAT the document states, or null when it does not say. */
export function vatFromText(text: string): number | null {
  // BWS: the VAT is the amount just before the total
  const bws = text.match(BWS_AMOUNT_LINE);
  if (bws) {
    const amounts = [...bws[1].matchAll(/(-?[\d.,]+)\s*SEK/g)].map((m) => swedishNumber(m[1]));
    return amounts[amounts.length - 2];
  }
  // Fortnox invoices, one line per rate: "Moms 25% 180,00 (720,00)"
  const perRate = [...text.matchAll(/^\s*Moms\s+\d+(?:[.,]\d+)?\s*%\s+([\d \t\u00a0]+,\d{2})\s*\(/gim)];
  if (perRate.length) return Math.round(perRate.reduce((sum, m) => sum + swedishNumber(m[1]), 0) * 100) / 100;
  // New Wave and Craft: "Moms25,00% av1.079,30\n269,83"
  const ofBase = text.match(/^\s*Moms\s*\d+(?:[.,]\d+)?\s*%\s*av\s*[\d.]*\d,\d{2}\s*([\d.]*\d,\d{2})/im);
  if (ofBase) return swedishNumber(ofBase[1]);
  // A line of its own, so that "Exkl. moms 1000,-" is not taken for the VAT: "MOMS 250,-", "Summa moms: 123,45"
  const line = text.match(/^\s*(?:summa\s+)?moms\s*:?\s*(\d[\d \t\u00a0.]*?)(?:,-|:-|,(\d{2}))\s*(?:SEK|kr)?\s*$/im);
  if (line) return swedishNumber(`${line[1]},${line[2] || "00"}`);
  return null;
}

function extractAmount(text: string): number | null {
  const bwsAmountLine = text.match(BWS_AMOUNT_LINE);
  if (bwsAmountLine) {
    const last = [...bwsAmountLine[1].matchAll(/([\d.,]+)\s*SEK/g)].pop()!;
    const val = parseFloat(last[1].replace(/\./g, "").replace(",", "."));
    if (!isNaN(val) && val > 0) return val;
  }

  const newWave = text.match(NEW_WAVE_TOTAL);
  if (newWave) return swedishNumber(newWave[2]);

  // The amount groups below never span lines: "Total:\n1\n143,60" is a quantity and a price, not 1143,60
  const patterns = [
    // Fortnox invoices: "Exkl. moms Moms Totalt ATT BETALA\n720,00 180,00 900,00\nSEK 900,00" – the first number after the heading is without VAT
    /ATT BETALA\s*\n[^\n]*\n\s*(?:SEK|EUR)\s*([\d \t\u00a0]+,\d{2})/,
    // PostNord: "Totalt (inkl. moms):\n336 kr" – whole kronor or "67.2"
    /Totalt\s*\(inkl\.?\s*moms\)\s*:?\s*(\d[\d \u00a0]*(?:[.,]\d{1,2})?)\s*kr\b/i,
    // Meta ads receipts: "Paid\nSEK20.00" (currency before the amount)
    /\bPaid\s*\n\s*(?:SEK|EUR|USD|DKK|GBP|€|\$|£)\s?([\d,.]*\d[.,]\d{2})/,
    // Stripe invoices (Anthropic): "Amount due$62.50 USD" – "Subtotal" comes first and excludes VAT
    /\bAmount\s+(?:due|paid)\s*[$€£]([\d,]*\d\.\d{2})\s*(?:USD|EUR|GBP|SEK)\b/,
    // Google invoices: "Totalt i EUR" with the value on the next line: "16,20 €"
    /Totalt\s+i\s+(?:EUR|SEK|USD|DKK|GBP)\s*\n\s*([\d\s.,]*\d[.,]\d{2})\s*(?:€|kr|\$|£)?/i,
    // Polish Fancywork: "DO ZAPŁATY: €52,48" or "POZOSTAŁO DO ZAPŁATY: €52,48"
    /(?:DO ZAPŁATY|POZOSTAŁO DO ZAPŁATY)\s*:?\s*€?\s*([\d\s]+[.,]\d{2})/i,
    // Polish: "Brutto (EUR)\n52,48" — total at bottom
    /Brutto\s*\(EUR\)\s*\n?\s*([\d\s]+[.,]\d{2})/i,
    // Receipts: "Amount paid: €123.45", "Betalt belopp: 123,45 kr", "Total charged $12.00"
    /(?:amount\s*paid|amount\s*charged|total\s*charged|paid\s*amount|betalt\s*belopp|debiterat\s*belopp|totalt\s*belopp|grand\s*total)\s*:?\s*(?:EUR|DKK|SEK|USD|GBP|€|\$|£)?\s*([\d \t\u00a0,.]+\d{2})/i,
    // English: "Total Amount: 1,234.56 EUR/DKK", "Total: €52.48"
    /(?:total\s*amount|amount\s*due|total)\s*:?\s*(?:EUR|DKK|SEK|USD|GBP|€|\$|£)?\s*([\d \t\u00a0,.]+\d{2})/i,
    // Fortnox: the payment slip's "Att betala:1 185,00 SEK" – the table above has "Belopp att betala\n0,00 …"
    /Att betala:\s*([\d\s]+[.,]\d{2})\s*SEK/i,
    // Whole kronor: "ATT BETALA 1250,-" or "Att betala: 1 250:-"
    /att\s+betala\s*:?\s*(?:SEK|kr)?\s*(\d[\d\s.]*?)\s*[,:]-/i,
    // Swedish: "Att betala: 12 345,67" or "Summa: 1 234,00 SEK"
    /(?:att\s+betala|total(?:t|belopp)?|summa|belopp)\s*:?\s*([\d \t\u00a0]+[.,]\d{2})/i,
    // Generic: amount followed by currency at end of line
    /([\d \t\u00a0]+[.,]\d{2})\s*(?:SEK|EUR|USD|DKK)\s*$/m,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      // Handle both 1.234,56 (EU) and 1,234.56 (US) formats
      let numStr = match[1].replace(/\s/g, "");
      // If comma is the decimal separator (EU format: 52,48 or 1.234,56)
      if (numStr.includes(",") && (!numStr.includes(".") || numStr.lastIndexOf(",") > numStr.lastIndexOf("."))) {
        numStr = numStr.replace(/\./g, "").replace(",", ".");
      }
      const val = parseFloat(numStr);
      if (!isNaN(val) && val > 0) return val;
    }
  }
  return null;
}

function extractDueDate(text: string): string | null {
  // New Wave and Craft: "FF-datum\n26-11-14" (YY-MM-DD)
  const ff = text.match(/FF-datum\s*:?\s*(\d{2})-(\d{2})-(\d{2})\b/i);
  if (ff) return `20${ff[1]}-${ff[2]}-${ff[3]}`;

  const patterns = [
    // Polish Fancywork: "Termin płatności:\n7 dni (2026-04-15)" (may be split across lines)
    /Termin p[łl]atno[śs]ci\s*:?[\s\S]*?\((\d{4}-\d{2}-\d{2})\)/i,
    // Swedish: "Förfallodatum: 2026-04-30"
    /(?:förfallo(?:datum|dag)|förfaller|due\s*date|betalningsdag)\s*:?\s*(\d{4}-\d{2}-\d{2})/i,
    // English: "Due Date: 30/04/2026" or "Payment due: 2026-04-30"
    /(?:due\s*date|payment\s*due)\s*:?\s*(\d{4}-\d{2}-\d{2})/i,
    // German: "Fälligkeitsdatum\n14.02.2026"
    /(?:due\s*date|payment\s*due|fälligkeitsdatum)\s*:?\s*(\d{2}[./-]\d{2}[./-]\d{4})/i,
    // Generic ISO date after "due" keyword
    /(?:förfaller|due|termin)\s*.*?(\d{4}-\d{2}-\d{2})/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      const raw = match[1];
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
      const parts = raw.split(/[./-]/);
      if (parts.length === 3) return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
  }
  return null;
}

function extractOcr(text: string): string | null {
  const match = text.match(/(?:OCR(?:-?nummer)?|referens(?:nummer)?)\s*:?\s*(\d{5,25})/i);
  return match ? match[1] : null;
}

function extractBankgiro(text: string): string | null {
  const match =
    text.match(/(?:bankgiro(?:nr|nummer)?|bg)\s*:?\s*(\d{3,4}-?\d{4})\b/i) ||
    // Blue Water: "55936546 (Bankgiro)"
    text.match(/\b(\d{3,4}-?\d{4})\s*\(Bankgiro\)/i);
  if (!match) return null;
  const digits = match[1].replace("-", "");
  return `${digits.slice(0, -4)}-${digits.slice(-4)}`;
}

function extractPlusgiro(text: string): string | null {
  const match = text.match(/(?:plusgiro|pg)\s*:?\s*(\d{2,6}-?\d{1})/i);
  return match ? match[1] : null;
}

function extractIban(text: string): string | null {
  const candidates: string[] = [];
  // "IBAN: DK12 3456 7890 1234 56" – groups may be separated by spaces
  const labelled = text.match(/\bIBAN\b[^\n]{0,12}?([A-Z]{2}\s?\d{2}(?:\s?[A-Z0-9]{2,4}){3,8})/i);
  if (labelled) candidates.push(labelled[1]);
  // Some layouts (Blue Water) put the labels and the values on separate lines
  for (const m of text.matchAll(/\b([A-Z]{2}\d{2}[A-Z0-9]{11,30})\b/g)) candidates.push(m[1]);
  // Polish invoices (Fancywork, inFakt): "Bank: 50 1140 2004 0000 3712 0700 7950" – a domestic
  // account number (NRB) is the IBAN without "PL"
  for (const m of text.matchAll(/(?:\b(?:bank|konto|konta|rachunek|rachunku|account)\b[^\n]{0,20}?|\bPL\s?)(\d{2}(?:\s?\d{4}){6})\b/gi)) {
    candidates.push("PL" + m[1]);
  }
  for (const candidate of candidates) {
    const iban = candidate.replace(/\s/g, "").toUpperCase();
    if (isValidIban(iban)) return iban;
  }
  return null;
}

/** ISO 13616 check digits – a misread account number must never end up in a payment file. */
export function isValidIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const digits = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let remainder = 0;
  for (const d of digits) remainder = (remainder * 10 + Number(d)) % 97;
  return remainder === 1;
}

function extractInvoiceNumber(text: string): string | null {
  const patterns = [
    // Blue Water: the document number follows the account number, "Your Account No:\n181751\n16631296"
    /Your Account No:\s*\n\s*\d+\s*\n\s*(\d{6,})/,
    // PostNord receipts: "Din beställning: #SBD3PRF60NZ16JDT" – the same order number as in the mail's subject
    /Din beställning:\s*#?([A-Z0-9]{8,})/,
    // inFakt (DTFtransfer): "Invoice ZB/2026/01/395", glued to the buyer's VAT number before it
    /(?:^|[^A-Za-z])Invoice\s+([A-Z]{1,4}\/\d{4}\/\d{2}\/\d+)/,
    // Fancywork since December 2026: "WDT/23/12/2026/DRUK"
    /\b((?:WDT|FV)\/\d+\/\d{1,2}\/\d{4}\/[A-Z]+)\b/,
    // Polish: "Nr: 8/4/2026/WDT/DTF" – but not the exchange-rate table, "Tabela kursów nr 245/A/NBP/2026"
    /Nr\s*:?\s*(?!\d+\/[A-Z]\/NBP)([\d/]+\/\w+(?:\/\w+)?)/i,
    // English: "Invoice No: INV-12345"
    // Stripe invoices (Anthropic): "Invoice number9BF0758D-6501309" – the hyphen is extracted as NUL
    /Invoice\s+number\s*([A-Z0-9]{8})[\s\u0000-](\d{4,})/,
    // Meta ads: "Invoice no. FBADS-708-106565845"
    /(?:fakturanr|faktura\s*nr|fakturanummer|invoice\s*(?:no\.?|number|#))\s*:?\s*([A-Z0-9/-]{2,30})/i,
    // New Wave and Craft: "Faktura\n51465819"
    /^Faktura\s*\n\s*(\d{8,9})\s*$/m,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[2] ? `${m[1]}-${m[2]}` : m[1];
  }
  return null;
}

/** Meta ads: "Reference number: KL2BT764J4" – the same code is on the card purchase ("FACEBK *KL2BT764J4"). */
export function paymentRefFromText(text: string): string | null {
  const m = text.match(/Reference\s+number\s*:?\s*([A-Z0-9]{8,12})\b/i);
  return m ? m[1].toUpperCase() : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "ma[jy]", "jun", "jul", "aug", "sep", "o[ck]t", "nov", "dec"];

/** "27 Sep 2026", "30 sep. 2026", "2026-09-27", "27.09.2026" → "2026-09-27" */
export function parseDateText(raw: string): string | null {
  const iso = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const numeric = raw.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (numeric) return `${numeric[3]}-${numeric[2].padStart(2, "0")}-${numeric[1].padStart(2, "0")}`;
  // "27 Sep 2026" or "September 21, 2026"
  const dayFirst = raw.match(/(\d{1,2})\s+([a-zåäö]+)\.?,?\s+(\d{4})/i);
  const monthFirst = raw.match(/([a-zåäö]+)\.?\s+(\d{1,2}),?\s+(\d{4})/i);
  const parts = dayFirst ? [dayFirst[1], dayFirst[2], dayFirst[3]] : monthFirst ? [monthFirst[2], monthFirst[1], monthFirst[3]] : null;
  if (!parts) return null;
  const [day, name, year] = parts;
  const month = MONTHS.findIndex((m) => new RegExp(`^${m}`, "i").test(name));
  return month < 0 ? null : `${year}-${String(month + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function extractIssueDate(text: string): string | null {
  // New Wave and Craft: "Fakt.datum\n26-12-21" (YY-MM-DD)
  const short = text.match(/Fakt\.?\s*datum\s*:?\s*(\d{2})-(\d{2})-(\d{2})\b/i);
  if (short) return `20${short[1]}-${short[2]}-${short[3]}`;

  const DATE = "(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[./-]\\d{1,2}[./-]\\d{4}|\\d{1,2}\\s+[A-Za-zåäö]+\\.?,?\\s+\\d{4}|[A-Za-z]+\\s+\\d{1,2},\\s+\\d{4})";
  const match =
    // Meta ads: "Invoice/payment date\n27 Sep 2026, 07:31"
    text.match(new RegExp(`Invoice\\/payment\\s+date\\s*\\n?\\s*${DATE}`, "i")) ||
    // PostNord receipts: "Transaktionsdatum:\n23 november 2026 kl. 12:35"
    text.match(new RegExp(`(?:invoice\\s*date|fakturadatum|date\\s*of\\s*issue|data\\s*wystawienia|rechnungsdatum|transaktionsdatum)\\s*:?\\s*\\n?\\s*${DATE}`, "i")) ||
    // Google: the values come before their labels – the first date after "Fakturanummer: 5708227824"
    text.match(/(?:Fakturanummer|Invoice number):\s*\d+[\s\S]{0,400}?(\d{1,2}\s+[A-Za-zåäö]+\.?\s+\d{4})/i);
  return match ? parseDateText(match[1]) : null;
}

function extractVendorName(text: string): string | null {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length > 0 && lines[0].length < 60) return lines[0];
  return null;
}

function extractCurrency(text: string): string | null {
  // Craft lists its accounts in SEK, EUR and USD – the currency of the total is the invoice's
  const newWave = text.match(NEW_WAVE_TOTAL);
  if (newWave) return newWave[1].toUpperCase();
  // Check for explicit currency markers
  // inFakt invoices total in € but also show the VAT "in PLN"
  if (/DO ZAPŁATY.*€/i.test(text) || /\bBrutto\s*\(EUR\)/i.test(text) || /\bEUR\b/.test(text) || /^Total[\d\s.,]+€/m.test(text)) return "EUR";
  // Meta ads: "SEK20.00"
  const prefixed = text.match(/\b(SEK|DKK|USD|GBP)(?=\d)/);
  if (prefixed) return prefixed[1];
  if (/\bDKK\b/.test(text)) return "DKK";
  if (/\bUSD\b/.test(text)) return "USD";
  if (/\bSEK\b/.test(text)) return "SEK";
  if (/\bPLN\b/.test(text)) return "PLN";
  if (/\bGBP\b/.test(text)) return "GBP";
  if (/€/.test(text)) return "EUR";
  if (/\d\s*kr\b/i.test(text)) return "SEK";
  if (/\$/.test(text)) return "USD";
  if (/£/.test(text)) return "GBP";
  return null;
}
