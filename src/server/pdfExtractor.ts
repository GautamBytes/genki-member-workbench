// Deterministic local PDF text extractor for synthetic medical invoices, slips, and lab reports.
// Parses real PDF text operators ((...) Tj) from local PDF buffers without external API calls.

import crypto from "node:crypto";
import type {
  ClassificationConfidence,
  CurrencyCode,
  DocumentRole,
  ExtractedLineItem
} from "../shared/types.js";

export interface ParsedPdfDocument {
  sha256: string;
  rawText: string;
  role: DocumentRole;
  classificationConfidence: ClassificationConfidence;
  classificationReason: string;
  provider: string;
  visitDate: string | null;
  invoiceNumber: string | null;
  currency: CurrencyCode;
  amount: number;
  lineItems: ExtractedLineItem[];
  diagnosis: string | null;
}

function unescapePdfLiteral(s: string): string {
  return s.replace(/\\\(/g, "(").replace(/\\\)/g, ")").replace(/\\\\/g, "\\");
}

export function extractLinesFromPdfBuffer(buf: Buffer): string[] {
  const raw = buf.toString("latin1");
  const lines: string[] = [];
  const tjRegex = /\(([^()]*(?:\\.[^()]*)*)\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = tjRegex.exec(raw)) !== null) {
    const text = unescapePdfLiteral(match[1]).trim();
    if (text.length > 0) {
      lines.push(text);
    }
  }
  return lines;
}

function parseMoneyAmount(text: string): { currency: CurrencyCode; amount: number } | null {
  const m = text.match(/\b(COP|EUR|USD)\s*([0-9][0-9,\.]*)/i);
  if (!m) return null;
  const currency = m[1].toUpperCase() as CurrencyCode;
  const digits = m[2].replace(/,/g, "");
  const amount = Number(digits);
  if (!Number.isFinite(amount)) return null;
  return { currency, amount };
}

export function parseSyntheticInvoicePdf(buf: Buffer, fallbackFilename: string): ParsedPdfDocument {
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const lines = extractLinesFromPdfBuffer(buf);
  const rawText = lines.join("\n");

  let provider = lines[0] ?? fallbackFilename.replace(/\.pdf$/i, "");
  let visitDate: string | null = null;
  let invoiceNumber: string | null = null;
  let diagnosis: string | null = null;
  let currency: CurrencyCode = "COP";
  let amount = 0;
  const lineItems: ExtractedLineItem[] = [];

  for (const line of lines) {
    const providerMatch = line.match(/^Provider:\s*(.+)$/i);
    if (providerMatch) {
      provider = providerMatch[1].trim();
    }

    const dateMatch = line.match(/^Visit Date:\s*(\d{4}-\d{2}-\d{2})$/i);
    if (dateMatch) {
      visitDate = dateMatch[1];
    }

    const invMatch = line.match(/^Invoice #:\s*(.+)$/i);
    if (invMatch) {
      invoiceNumber = invMatch[1].trim();
    }

    const diagMatch = line.match(/^Diagnosis:\s*(.+)$/i);
    if (diagMatch) {
      diagnosis = diagMatch[1].trim();
    }

    const itemMatch = line.match(/^ITEM:\s*(.+?)\s*\|\s*(COP|EUR|USD)\s*([0-9][0-9,\.]*)$/i);
    if (itemMatch) {
      const desc = itemMatch[1].trim();
      const itemCurrency = itemMatch[2].toUpperCase() as CurrencyCode;
      const itemAmount = Number(itemMatch[3].replace(/,/g, ""));
      if (Number.isFinite(itemAmount)) {
        currency = itemCurrency;
        lineItems.push({
          id: `li_${lineItems.length + 1}`,
          description: desc,
          amount: itemAmount
        });
      }
    }

    if (/^TOTAL\b/i.test(line)) {
      const parsed = parseMoneyAmount(line);
      if (parsed) {
        currency = parsed.currency;
        amount = parsed.amount;
      }
    }
  }

  if (amount === 0 && lineItems.length > 0) {
    amount = lineItems.reduce((acc, item) => acc + item.amount, 0);
  }

  const upper = rawText.toUpperCase();
  const hasLabSignal =
    upper.includes("LAB REPORT") ||
    upper.includes("LABORATORY RESULTS") ||
    upper.includes("DIAGNOSTIC TEST REPORT") ||
    upper.includes("CLINICAL PATHOLOGY") ||
    upper.includes("BLOOD COUNT") ||
    upper.includes("C-REACTIVE PROTEIN") ||
    upper.includes("COAGULATION PROFILE");
  const hasSlipSignal =
    upper.includes("PAYMENT SLIP ONLY") ||
    upper.includes("CARD TERMINAL") ||
    upper.includes("POS PAYMENT") ||
    upper.includes("NO ITEMIZED BREAKDOWN");
  const hasInvoiceSignal =
    upper.includes("FACTURA ELECTRONICA") ||
    upper.includes("ITEMIZED MEDICAL INVOICE") ||
    upper.includes("ITEMIZED SPECIALIST INVOICE") ||
    upper.includes("ITEMIZED PHARMACY") ||
    upper.includes("DIAGNOSTIC IMAGING INVOICE") ||
    upper.includes("PHYSIOTHERAPY INVOICE") ||
    (lineItems.length > 0 && amount > 0);
  const hasClinicalNoteSignal =
    upper.includes("CLINICAL NOTE") || upper.includes("DISCHARGE SUMMARY");

  let role: DocumentRole = "UNCERTAIN";
  let classificationConfidence: ClassificationConfidence = "UNCERTAIN";
  let classificationReason =
    "Document text lacks clear laboratory, invoice, or payment-slip markers; manual review required.";

  if (hasSlipSignal) {
    role = "PAYMENT_SLIP_ONLY";
    classificationConfidence = "HIGH";
    classificationReason = "Matched card terminal / lump-sum payment slip without itemized services.";
  } else if (hasLabSignal) {
    role = "LAB_RESULTS";
    classificationConfidence = "HIGH";
    classificationReason = "Matched clinical pathology / laboratory test results report.";
  } else if (hasInvoiceSignal) {
    role = "ITEMIZED_INVOICE";
    classificationConfidence = "HIGH";
    classificationReason = "Matched itemized medical/pharmacy invoice with structured service lines.";
  } else if (hasClinicalNoteSignal) {
    role = "CLINICAL_NOTE";
    classificationConfidence = "HIGH";
    classificationReason = "Matched clinical note / discharge summary.";
  }

  return {
    sha256,
    rawText,
    role,
    classificationConfidence,
    classificationReason,
    provider,
    visitDate,
    invoiceNumber,
    currency,
    amount,
    lineItems,
    diagnosis
  };
}

export function convertToEurEstimate(amount: number, currency: CurrencyCode): number {
  if (currency === "EUR") return Math.round(amount * 100) / 100;
  if (currency === "USD") return Math.round(amount * 0.92 * 100) / 100;
  // Deterministic illustrative FX rate for local synthetic COP fixtures (1 EUR = 4413 COP)
  return Math.round((amount / 4413) * 100) / 100;
}
