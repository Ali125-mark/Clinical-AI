/**
 * Privacy Protection Layer
 *
 * Anonymizes patient data before sending to any AI model.
 * Real PII (names, dates, locations) is replaced with neutral tokens.
 * A session-scoped mapping allows safe logging without exposing real data.
 *
 * Techniques used:
 * - Pseudonymization: names → deterministic codes (PATIENT-XXXX)
 * - Date generalization: specific dates → relative age ranges
 * - Text redaction: phone/email/ID patterns removed
 * - Field stripping: only medically relevant fields reach AI
 */

import { createHash } from "crypto";

// ── Helpers ──────────────────────────────────────────────────────────────────

function hashToken(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex").slice(0, 6).toUpperCase();
}

function pseudonymizeName(name: string): string {
  return `PATIENT-${hashToken(name)}`;
}

function generalizeAge(age: number | null | undefined): string {
  if (age == null) return "adult";
  if (age < 2)  return "infant (0-2 years)";
  if (age < 12) return "child (2-12 years)";
  if (age < 18) return "adolescent (12-18 years)";
  if (age < 40) return "young adult (18-40 years)";
  if (age < 60) return "middle-aged adult (40-60 years)";
  if (age < 75) return "older adult (60-75 years)";
  return "elderly (75+ years)";
}

const PII_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  // Phone numbers
  { pattern: /(\+?\d[\d\s\-().]{7,}\d)/g, replacement: "[PHONE-REDACTED]" },
  // Email addresses
  { pattern: /[\w.+-]+@[\w-]+\.[a-z]{2,}/gi, replacement: "[EMAIL-REDACTED]" },
  // National ID / passport numbers (common formats)
  { pattern: /\b[A-Z]{1,2}\d{6,9}\b/g, replacement: "[ID-REDACTED]" },
  // Explicit date strings (DD/MM/YYYY, YYYY-MM-DD, etc.)
  { pattern: /\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b/g, replacement: "[DATE-REDACTED]" },
  { pattern: /\b\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}\b/g, replacement: "[DATE-REDACTED]" },
  // Hospital / clinic names with proper nouns (heuristic)
  { pattern: /\b(مستشفى|hospital|clinic|مركز|center)\s+[\w\u0600-\u06FF]+/gi, replacement: "[FACILITY-REDACTED]" },
  // City/region names in Arabic (common pattern after في/من/بـ)
  { pattern: /(?:في|من|بـ?)\s+[\u0600-\u06FF]{3,}/g, replacement: "[LOCATION-REDACTED]" },
];

function redactPII(text: string): string {
  let result = text;
  for (const { pattern, replacement } of PII_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

// ── Public API ────────────────────────────────────────────────────────────────

export interface AnonymizedCase {
  pseudoId: string;
  anonymizedPrompt: string;
}

export interface AnonymizedMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * Anonymize a structured patient case before sending for AI analysis.
 * Returns the sanitized prompt and a pseudonymous patient ID for audit logs.
 */
export function anonymizeCase(caseRecord: {
  patientName: string;
  age?: number | null;
  gender?: string | null;
  chiefComplaint: string;
  symptoms: string;
  medicalHistory?: string | null;
  medications?: string | null;
  allergies?: string | null;
}): AnonymizedCase {
  const pseudoId = pseudonymizeName(caseRecord.patientName);
  const ageLabel = generalizeAge(caseRecord.age);
  const gender = caseRecord.gender ?? "unspecified";

  const anonymizedPrompt = `Patient Case (anonymized for privacy):
- Patient ID: ${pseudoId}
- Age Group: ${ageLabel}
- Gender: ${gender}
- Chief Complaint: ${redactPII(caseRecord.chiefComplaint)}
- Symptoms: ${redactPII(caseRecord.symptoms)}
- Medical History: ${redactPII(caseRecord.medicalHistory ?? "None reported")}
- Current Medications: ${redactPII(caseRecord.medications ?? "None reported")}
- Allergies: ${redactPII(caseRecord.allergies ?? "None reported")}

Please analyze this case and provide differential diagnoses, suggested tests, treatment options, follow-up questions, and flag any emergencies. Return valid JSON only.`;

  return { pseudoId, anonymizedPrompt };
}

/**
 * Sanitize free-text chat messages before sending to AI models.
 * Applies PII redaction while preserving medical content.
 */
export function anonymizeChatHistory(
  messages: Array<{ role: "user" | "assistant"; content: string }>
): AnonymizedMessage[] {
  return messages.map((m) => ({
    role: m.role,
    // Only redact user messages; assistant messages are already AI-generated
    content: m.role === "user" ? redactPII(m.content) : m.content,
  }));
}

/**
 * Log-safe summary: returns only the pseudoId and field presence,
 * never actual PII values.
 */
export function privacyAuditLog(caseRecord: {
  patientName: string;
  age?: number | null;
  chiefComplaint: string;
}): Record<string, unknown> {
  return {
    pseudoId: pseudonymizeName(caseRecord.patientName),
    hasAge: caseRecord.age != null,
    chiefComplaintLength: caseRecord.chiefComplaint.length,
    timestamp: new Date().toISOString(),
    privacyLayer: "v1-jaccard-anonymize",
  };
}
