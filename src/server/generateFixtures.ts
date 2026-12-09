import fs from "node:fs";
import path from "node:path";
import { buildSyntheticPdfBuffer, type SyntheticPdfSpec } from "./pdfGenerator.js";

export const SYNTHETIC_PDF_SPECS: SyntheticPdfSpec[] = [
  {
    filename: "01_clinica_del_country_er_2026-10-18.pdf",
    clinicHeader: "Clinica del Country - Urgencias",
    clinicSubheader: "Cra. 16 #82-57, Bogota, Colombia · NIT 860.009.423-1",
    documentBanner: "FACTURA ELECTRONICA DE VENTA - ITEMIZED MEDICAL INVOICE",
    metadataLines: [
      "Provider: Clinica del Country - Urgencias, Bogota",
      "Patient: Sofia Morales (Member ID: GNK-NAT-44102)",
      "Visit Date: 2026-10-18",
      "Invoice #: CDC-2026-88104",
      "Diagnosis: S83.6 - Acute sprain and strain of left knee"
    ],
    itemRows: [
      { description: "Emergency Orthopedic Triage & Specialist Evaluation", amountFormatted: "COP 380,000" },
      { description: "Left Knee Diagnostic X-Ray (AP & Lateral Views)", amountFormatted: "COP 260,000" }
    ],
    totalLine: "TOTAL PAID: COP 640,000 (Card Visa ****4821 - Paid in full)",
    footerNotes: [
      "Attending Physician: Dr. Camilo Restrepo, MD (Reg. 79412-CO)",
      "Includes clinical summary and proof of payment."
    ]
  },
  {
    filename: "02_farmatodo_pharmacy_2026-10-19.pdf",
    clinicHeader: "Farmatodo Colombia - Chico",
    clinicSubheader: "Calle 93 #14-20, Bogota, Colombia · NIT 900.205.118-4",
    documentBanner: "ITEMIZED PHARMACY & MEDICAL SUPPLY INVOICE",
    metadataLines: [
      "Provider: Farmatodo Chico, Bogota",
      "Patient: Sofia Morales (Member ID: GNK-NAT-44102)",
      "Visit Date: 2026-10-19",
      "Invoice #: FT-BOG-55291",
      "Diagnosis: S83.6 - Prescribed post-injury anti-inflammatory & brace"
    ],
    itemRows: [
      { description: "Naproxen 500mg Prescription Pack (20 tablets)", amountFormatted: "COP 64,500" },
      { description: "Hinged Orthopedic Knee Stabilizer Brace (Size M)", amountFormatted: "COP 54,000" }
    ],
    totalLine: "TOTAL PAID: COP 118,500 (Debit Card - Paid in full)",
    footerNotes: [
      "Dispensed against Rx #CDC-2026-88104 signed by Dr. Camilo Restrepo.",
      "Receipt includes individual unit breakdown and tax registration."
    ]
  },
  {
    filename: "03_imagensalud_mri_2026-10-21.pdf",
    clinicHeader: "Centro Diagnostico ImagenSalud",
    clinicSubheader: "Av. Carrera 15 #104-33, Bogota, Colombia · NIT 900.742.901-8",
    documentBanner: "FACTURA ELECTRONICA - DIAGNOSTIC IMAGING INVOICE",
    metadataLines: [
      "Provider: Centro Diagnostico ImagenSalud, Bogota",
      "Patient: Sofia Morales (Member ID: GNK-NAT-44102)",
      "Visit Date: 2026-10-21",
      "Invoice #: IMG-2026-4418",
      "Diagnosis: S83.2 - Suspected medial meniscus tear, left knee"
    ],
    itemRows: [
      { description: "MRI Left Knee without Contrast (1.5T Orthopedic Protocol)", amountFormatted: "COP 1,280,000" },
      { description: "Musculoskeletal Radiologist Interpretation Fee", amountFormatted: "COP 140,000" }
    ],
    totalLine: "TOTAL PAID: COP 1,420,000 (Visa ****4821 - Paid in full)",
    footerNotes: [
      "Radiologist: Dra. Paula Mendoza, MD (Reg. 66109-CO)",
      "Original electronic invoice copy."
    ]
  },
  {
    filename: "04_imagensalud_mri_2026-10-21_mobile_rescan.pdf",
    clinicHeader: "Centro Diagnostico ImagenSalud",
    clinicSubheader: "Av. Carrera 15 #104-33, Bogota, Colombia · NIT 900.742.901-8",
    documentBanner: "FACTURA ELECTRONICA - DIAGNOSTIC IMAGING INVOICE (RE-SCAN COPY)",
    metadataLines: [
      "Provider: Centro Diagnostico ImagenSalud, Bogota",
      "Patient: Sofia Morales (Member ID: GNK-NAT-44102)",
      "Visit Date: 2026-10-21",
      "Invoice #: IMG-2026-4418",
      "Diagnosis: S83.2 - Suspected medial meniscus tear, left knee"
    ],
    itemRows: [
      { description: "MRI Left Knee without Contrast (1.5T Orthopedic Protocol)", amountFormatted: "COP 1,280,000" },
      { description: "Musculoskeletal Radiologist Interpretation Fee", amountFormatted: "COP 140,000" }
    ],
    totalLine: "TOTAL PAID: COP 1,420,000 (Visa ****4821 - Paid in full)",
    footerNotes: [
      "Mobile camera re-scan uploaded 12 minutes after original PDF.",
      "Identical Invoice # IMG-2026-4418, date, and amount."
    ]
  },
  {
    filename: "05_ortopedia_andina_card_slip_2026-10-24.pdf",
    clinicHeader: "Ortopedia Andina Consultorio",
    clinicSubheader: "Terminal POS Redeban #88412 · Bogota, Colombia",
    documentBanner: "CARD TERMINAL PAYMENT SLIP ONLY (NOT AN ITEMIZED INVOICE)",
    metadataLines: [
      "Provider: Ortopedia Andina Consultorio, Bogota",
      "Patient: Sofia Morales",
      "Visit Date: 2026-10-24",
      "Invoice #: POS-SLIP-7719",
      "Authorization Code: 604829 · Visa ****4821"
    ],
    itemRows: [],
    totalLine: "TOTAL PAID: COP 490,000 (Lump-sum POS payment - No itemized breakdown)",
    footerNotes: [
      "Notice: This card slip confirms payment only and lacks itemized service codes",
      "and diagnosis details. Request Factura Electronica detallada from clinic billing."
    ]
  },
  {
    filename: "06_fisiomove_rehab_2026-10-28.pdf",
    clinicHeader: "FisioMove Rehabilitacion Deportiva",
    clinicSubheader: "Calle 85 #12-45, Bogota, Colombia · NIT 901.114.320-2",
    documentBanner: "FACTURA ELECTRONICA - PHYSIOTHERAPY INVOICE",
    metadataLines: [
      "Provider: FisioMove Rehabilitacion, Bogota",
      "Patient: Sofia Morales (Member ID: GNK-NAT-44102)",
      "Visit Date: 2026-10-28",
      "Invoice #: FM-2026-3092",
      "Diagnosis: S83.2 - Pre-surgical knee stabilization physiotherapy"
    ],
    itemRows: [
      { description: "Initial Orthopedic Physiotherapy Assessment", amountFormatted: "COP 130,000" },
      { description: "Targeted Cryotherapy & Range-of-Motion Rehab Session", amountFormatted: "COP 90,000" }
    ],
    totalLine: "TOTAL PAID: COP 220,000 (Visa ****4821 - Paid in full)",
    footerNotes: [
      "Therapist: Lic. Andres Herrera, PT (Reg. 41208-CO)",
      "Pre-transition visit (occurred Oct 28, 2026 before Nov 1 renewal)."
    ]
  },
  // Supporting local fixtures attached during the demo flow:
  {
    filename: "07_ortopedia_andina_itemized_2026-10-24.pdf",
    clinicHeader: "Ortopedia Andina Consultorio",
    clinicSubheader: "Calle 119 #7-14 Cons. 408, Bogota, Colombia · NIT 900.812.644-5",
    documentBanner: "FACTURA ELECTRONICA DETALLADA - ITEMIZED SPECIALIST INVOICE",
    metadataLines: [
      "Provider: Ortopedia Andina Consultorio, Bogota",
      "Patient: Sofia Morales (Member ID: GNK-NAT-44102)",
      "Visit Date: 2026-10-24",
      "Invoice #: OA-2026-1194",
      "Diagnosis: S83.2 - Medial meniscus tear confirmed on MRI; arthroscopy recommended"
    ],
    itemRows: [
      { description: "Orthopedic Surgeon Consultation & MRI Review", amountFormatted: "COP 310,000" },
      { description: "Diagnostic Joint Ultrasound & Effusion Assessment", amountFormatted: "COP 180,000" }
    ],
    totalLine: "TOTAL PAID: COP 490,000 (Matches Visa POS-SLIP-7719)",
    footerNotes: [
      "Specialist: Dr. Mateo Salazar, Orthopedic Surgeon (Reg. 55821-CO)",
      "Issued following member clinic billing request."
    ]
  },
  {
    filename: "08_colcan_lab_results_2026-10-25.pdf",
    clinicHeader: "Laboratorio Clinico Colcan",
    clinicSubheader: "Av. 19 #102-31, Bogota, Colombia · Clinical Pathology",
    documentBanner: "LABORATORY RESULTS - SUPPLEMENTAL DIAGNOSTIC TEST REPORT",
    metadataLines: [
      "Provider: Laboratorio Clinico Colcan, Bogota",
      "Patient: Sofia Morales (Member ID: GNK-NAT-44102)",
      "Visit Date: 2026-10-25",
      "Invoice #: LAB-COL-90218",
      "Diagnosis: S83.2 - Pre-operative clearance panel & inflammatory markers"
    ],
    itemRows: [
      { description: "Complete Blood Count (CBC) & Coagulation Profile (PT/INR): Normal", amountFormatted: "COP 0" },
      { description: "C-Reactive Protein (CRP) Quantitative: 4.1 mg/L (Mild post-injury)", amountFormatted: "COP 0" }
    ],
    totalLine: "TOTAL PAID: COP 0 (Supplemental clinical lab report - No additional fee claimed)",
    footerNotes: [
      "Clinical Pathologist: Dra. Laura Pineda, MD (Reg. 88310-CO)",
      "Uploaded as post-submission supplement requested by insurer reviewer."
    ]
  }
];

export function ensureSyntheticPdfFixtures(fixturesDir: string): void {
  fs.mkdirSync(fixturesDir, { recursive: true });
  for (const spec of SYNTHETIC_PDF_SPECS) {
    const outPath = path.join(fixturesDir, spec.filename);
    const buf = buildSyntheticPdfBuffer(spec);
    fs.writeFileSync(outPath, buf);
  }
}

// Allow running directly via `npm run generate:pdfs`
if (process.argv[1] && process.argv[1].endsWith("generateFixtures.ts")) {
  const dir = path.resolve(process.cwd(), "fixtures/pdfs");
  ensureSyntheticPdfFixtures(dir);
  console.log(`Generated ${SYNTHETIC_PDF_SPECS.length} synthetic PDF fixtures in ${dir}`);
}
