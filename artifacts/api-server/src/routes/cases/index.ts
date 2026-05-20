import { Router } from "express";
import { db } from "@workspace/db";
import { patientCasesTable, caseAnalysesTable } from "@workspace/db";
import { generateParallel } from "../../lib/parallel-ai";
import { anonymizeCase, privacyAuditLog } from "../../lib/privacy";
import { eq, desc } from "drizzle-orm";

const router = Router();

// GET /cases - list all cases
router.get("/cases", async (req, res) => {
  try {
    const cases = await db
      .select()
      .from(patientCasesTable)
      .orderBy(desc(patientCasesTable.createdAt));
    res.json(cases);
  } catch (err) {
    req.log.error({ err }, "Failed to list cases");
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /cases - create a new case
router.post("/cases", async (req, res) => {
  try {
    const { patientName, age, gender, chiefComplaint, symptoms, medicalHistory, medications, allergies } = req.body;
    if (!patientName || !chiefComplaint || !symptoms) {
      res.status(400).json({ error: "patientName, chiefComplaint, and symptoms are required" });
      return;
    }
    const [newCase] = await db
      .insert(patientCasesTable)
      .values({ patientName, age: age ?? null, gender: gender ?? null, chiefComplaint, symptoms, medicalHistory: medicalHistory ?? null, medications: medications ?? null, allergies: allergies ?? null })
      .returning();
    res.status(201).json(newCase);
  } catch (err) {
    req.log.error({ err }, "Failed to create case");
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /cases/:id - get case with latest analysis
router.get("/cases/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const [caseRecord] = await db
      .select()
      .from(patientCasesTable)
      .where(eq(patientCasesTable.id, id));
    if (!caseRecord) {
      res.status(404).json({ error: "Case not found" });
      return;
    }
    const [latestAnalysis] = await db
      .select()
      .from(caseAnalysesTable)
      .where(eq(caseAnalysesTable.caseId, id))
      .orderBy(desc(caseAnalysesTable.createdAt))
      .limit(1);
    res.json({ ...caseRecord, latestAnalysis: latestAnalysis ?? null });
  } catch (err) {
    req.log.error({ err }, "Failed to get case");
    res.status(500).json({ error: "Internal server error" });
  }
});

// PUT /cases/:id - update a case
router.put("/cases/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { patientName, age, gender, chiefComplaint, symptoms, medicalHistory, medications, allergies } = req.body;
    const [updated] = await db
      .update(patientCasesTable)
      .set({ patientName, age: age ?? null, gender: gender ?? null, chiefComplaint, symptoms, medicalHistory: medicalHistory ?? null, medications: medications ?? null, allergies: allergies ?? null, updatedAt: new Date() })
      .where(eq(patientCasesTable.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Case not found" });
      return;
    }
    res.json(updated);
  } catch (err) {
    req.log.error({ err }, "Failed to update case");
    res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /cases/:id
router.delete("/cases/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await db.delete(patientCasesTable).where(eq(patientCasesTable.id, id));
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to delete case");
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /cases/:id/analyses - list analyses
router.get("/cases/:id/analyses", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const analyses = await db
      .select()
      .from(caseAnalysesTable)
      .where(eq(caseAnalysesTable.caseId, id))
      .orderBy(desc(caseAnalysesTable.createdAt));
    res.json(analyses);
  } catch (err) {
    req.log.error({ err }, "Failed to list analyses");
    res.status(500).json({ error: "Internal server error" });
  }
});

const ANALYSIS_SYSTEM_PROMPT = `You are an expert clinical decision support system (CDSS) assisting physicians. You are NOT replacing a physician - you are providing data-driven assistance only.

Your output must be valid JSON only (no markdown, no extra text) with this exact structure:
{
  "differentialDiagnoses": [
    {
      "name": "Diagnosis name",
      "confidence": 0.85,
      "description": "Brief explanation of why this diagnosis fits",
      "icdCode": "ICD-10 code if known"
    }
  ],
  "suggestedTests": [
    {
      "name": "Test name",
      "type": "lab|imaging|other",
      "reason": "Why this test is needed",
      "urgency": "routine|urgent|stat"
    }
  ],
  "treatments": [
    {
      "name": "Treatment name",
      "type": "medication|procedure|lifestyle|referral",
      "description": "Description based on clinical guidelines",
      "dosageRange": "General dosage range if medication (or null)",
      "contraindications": "Key contraindications (or null)",
      "interactions": "Notable drug interactions (or null)"
    }
  ],
  "followUpQuestions": ["Question 1?", "Question 2?"],
  "isEmergency": false,
  "emergencyReason": null,
  "summary": "Brief clinical summary"
}

IMPORTANT DISCLAIMER: Always base diagnoses on presented symptoms. Order differential diagnoses by likelihood (confidence 0.0-1.0). Flag emergencies when you see red flags like chest pain with radiation, stroke symptoms, severe allergic reactions, etc.`;

// POST /cases/:id/analyze - AI analysis
router.post("/cases/:id/analyze", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const [caseRecord] = await db
      .select()
      .from(patientCasesTable)
      .where(eq(patientCasesTable.id, id));
    if (!caseRecord) {
      res.status(404).json({ error: "Case not found" });
      return;
    }

    // ── Privacy Layer ─────────────────────────────────────────────────────────
    // Anonymize patient data before it reaches any AI model.
    // Real names are replaced with pseudonymous IDs; PII is redacted.
    const { pseudoId, anonymizedPrompt } = anonymizeCase(caseRecord);
    req.log.info(
      privacyAuditLog(caseRecord),
      "Privacy: case anonymized before AI dispatch"
    );

    // Call all three models in parallel with anonymized data only
    const { merged, source } = await generateParallel(ANALYSIS_SYSTEM_PROMPT, [
      { role: "user", content: anonymizedPrompt },
    ]);
    req.log.info({ source, pseudoId }, "Parallel AI completed");

    let analysisData: {
      differentialDiagnoses: Array<{ name: string; confidence: number; description: string; icdCode?: string | null }>;
      suggestedTests: Array<{ name: string; type: "lab" | "imaging" | "other"; reason: string; urgency: "routine" | "urgent" | "stat" }>;
      treatments: Array<{ name: string; type: "medication" | "procedure" | "lifestyle" | "referral"; description: string; dosageRange?: string | null; contraindications?: string | null; interactions?: string | null }>;
      followUpQuestions: string[];
      isEmergency: boolean;
      emergencyReason: string | null;
      summary: string;
    };

    try {
      const cleaned = merged.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
      analysisData = JSON.parse(cleaned);
    } catch {
      req.log.error({ merged }, "Failed to parse parallel AI response");
      res.status(500).json({ error: "Failed to parse AI analysis" });
      return;
    }

    const isEmergency = analysisData.isEmergency ?? false;

    const [analysis] = await db
      .insert(caseAnalysesTable)
      .values({
        caseId: id,
        differentialDiagnoses: analysisData.differentialDiagnoses ?? [],
        suggestedTests: analysisData.suggestedTests ?? [],
        treatments: analysisData.treatments ?? [],
        followUpQuestions: analysisData.followUpQuestions ?? [],
        isEmergency,
        emergencyReason: analysisData.emergencyReason ?? null,
        summary: analysisData.summary ?? "",
      })
      .returning();

    // Update case status
    await db
      .update(patientCasesTable)
      .set({ status: isEmergency ? "emergency" : "analyzed", isEmergency, updatedAt: new Date() })
      .where(eq(patientCasesTable.id, id));

    res.json(analysis);
  } catch (err) {
    req.log.error({ err }, "Failed to analyze case");
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /transcribe - Standalone transcription (placeholder)
router.post("/transcribe", async (req, res) => {
  res.status(501).json({ error: "Voice transcription not available" });
});

// POST /cases/:id/transcribe - Voice to text (placeholder)
router.post("/cases/:id/transcribe", async (req, res) => {
  res.status(501).json({ error: "Voice transcription not available" });
});

export default router;
