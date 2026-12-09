// Minimal deterministic PDF 1.4 generator for real local synthetic medical invoices & slips.
// Uses uncompressed Helvetica streams so both browser PDF viewers and local extractors read them cleanly.

export interface SyntheticPdfSpec {
  filename: string;
  clinicHeader: string;
  clinicSubheader: string;
  documentBanner: string;
  metadataLines: string[];
  itemRows?: { description: string; amountFormatted: string }[];
  totalLine: string;
  footerNotes: string[];
}

function escapePdfText(input: string): string {
  // Normalize common Latin diacritics to clean ASCII/WinAnsi safe text for Type1 Helvetica
  const normalized = input
    .replace(/€|EUR/g, (m) => (m === "€" ? "EUR " : m))
    .replace(/[áàäâ]/g, "a")
    .replace(/[ÁÀÄÂ]/g, "A")
    .replace(/[éèëê]/g, "e")
    .replace(/[ÉÈËÊ]/g, "E")
    .replace(/[íìïî]/g, "i")
    .replace(/[ÍÌÏÎ]/g, "I")
    .replace(/[óòöô]/g, "o")
    .replace(/[ÓÒÖÔ]/g, "O")
    .replace(/[úùüû]/g, "u")
    .replace(/[ÚÙÜÛ]/g, "U")
    .replace(/ñ/g, "n")
    .replace(/Ñ/g, "N")
    .replace(/[—–]/g, "-")
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"');
  return normalized.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function buildSyntheticPdfBuffer(spec: SyntheticPdfSpec): Buffer {
  const cmds: string[] = [];

  // Subtle top accent bar (muted teal RGB 0.06, 0.43, 0.43)
  cmds.push("0.06 0.43 0.43 rg");
  cmds.push("48 762 516 6 re f");

  // Header
  cmds.push("0.08 0.13 0.17 rg");
  cmds.push("BT /F2 15 Tf 48 738 Td (" + escapePdfText(spec.clinicHeader) + ") Tj ET");
  cmds.push("0.35 0.42 0.46 rg");
  cmds.push("BT /F1 9.5 Tf 48 722 Td (" + escapePdfText(spec.clinicSubheader) + ") Tj ET");

  // Document type banner box
  cmds.push("0.94 0.96 0.96 rg");
  cmds.push("48 686 516 24 re f");
  cmds.push("0.06 0.43 0.43 rg");
  cmds.push("BT /F2 11 Tf 56 694 Td (" + escapePdfText(spec.documentBanner) + ") Tj ET");

  // Metadata lines
  let y = 662;
  cmds.push("0.10 0.14 0.18 rg");
  for (const line of spec.metadataLines) {
    cmds.push(`BT /F1 10 Tf 48 ${y} Td (${escapePdfText(line)}) Tj ET`);
    y -= 16;
  }

  // Divider
  y -= 6;
  cmds.push("0.82 0.85 0.86 RG 0.8 w");
  cmds.push(`48 ${y} m 564 ${y} l S`);
  y -= 20;

  // Line items table (if present)
  if (spec.itemRows && spec.itemRows.length > 0) {
    cmds.push("0.20 0.27 0.31 rg");
    cmds.push(`BT /F2 10 Tf 48 ${y} Td (ITEMIZED SERVICES) Tj ET`);
    cmds.push(`BT /F2 10 Tf 430 ${y} Td (AMOUNT) Tj ET`);
    y -= 14;
    cmds.push("0.88 0.90 0.91 RG 0.5 w");
    cmds.push(`48 ${y} m 564 ${y} l S`);
    y -= 18;

    cmds.push("0.10 0.14 0.18 rg");
    for (const row of spec.itemRows) {
      cmds.push(
        `BT /F1 10 Tf 48 ${y} Td (${escapePdfText(`ITEM: ${row.description} | ${row.amountFormatted}`)}) Tj ET`
      );
      y -= 17;
    }
  } else if (Array.isArray(spec.itemRows) && spec.itemRows.length === 0) {
    cmds.push("0.65 0.25 0.12 rg");
    cmds.push(`BT /F2 10 Tf 48 ${y} Td (NO ITEMIZED BREAKDOWN ON THIS RECEIPT) Tj ET`);
    y -= 18;
  }

  // Total box
  y -= 8;
  cmds.push("0.94 0.96 0.96 rg");
  cmds.push(`48 ${y - 8} 516 26 re f`);
  cmds.push("0.08 0.13 0.17 rg");
  cmds.push(`BT /F2 11.5 Tf 56 ${y} Td (${escapePdfText(spec.totalLine)}) Tj ET`);
  y -= 34;

  // Footer notes
  cmds.push("0.30 0.36 0.40 rg");
  for (const note of spec.footerNotes) {
    cmds.push(`BT /F1 9 Tf 48 ${y} Td (${escapePdfText(note)}) Tj ET`);
    y -= 14;
  }

  // Synthetic watermark line at bottom
  cmds.push("0.45 0.50 0.54 rg");
  cmds.push(
    "BT /F1 8 Tf 48 48 Td (SYNTHETIC FIXTURE DOCUMENT - Independent Genki-inspired local prototype - No real patient data) Tj ET"
  );

  const streamBody = cmds.join("\n") + "\n";
  const streamLength = Buffer.byteLength(streamBody, "utf8");

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n",
    `6 0 obj\n<< /Length ${streamLength} >>\nstream\n${streamBody}endstream\nendobj\n`
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "utf8");
}
