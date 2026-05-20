import { Router } from "express";
import { db } from "@workspace/db";
import { chatSessionsTable, chatMessagesTable } from "@workspace/db";
import { generateParallel } from "../../lib/parallel-ai";
import { analyzeImageWithVision } from "../../lib/gemini";
import { anonymizeChatHistory } from "../../lib/privacy";
import OpenAI, { toFile } from "openai";

import { eq, desc, asc } from "drizzle-orm";

function getOpenAIClient(): OpenAI {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is not set.");
  }
  return new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

function extractDisplayText(parsed: Record<string, unknown>): string {
  if (parsed.type === "analysis") {
    const diagnoses = (parsed.diagnoses as Array<{ name: string }> | undefined) ?? [];
    if (diagnoses.length > 0) {
      return `التشخيص المحتمل: ${diagnoses.map((d) => d.name).join("، ")}`;
    }
    return "تم إجراء التحليل الطبي.";
  }
  if (parsed.type === "question") {
    return "يحتاج المساعد لمزيد من المعلومات.";
  }
  return "";
}

function parseAIResponse(merged: string): { analysisData: Record<string, unknown> | null; displayText: string } {
  try {
    const stripped = merged.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(stripped);
    } catch {
      const s = stripped.indexOf("{");
      const e = stripped.lastIndexOf("}");
      if (s !== -1 && e > s) parsed = JSON.parse(stripped.slice(s, e + 1));
    }

    if (parsed && (parsed.type === "analysis" || parsed.type === "question")) {
      const displayText = (parsed.text as string) || extractDisplayText(parsed);
      return { analysisData: parsed, displayText };
    }
    if (parsed) {
      return { analysisData: null, displayText: (parsed.text as string) || merged };
    }
    return { analysisData: null, displayText: merged };
  } catch {
    return { analysisData: null, displayText: merged };
  }
}

const router = Router();

const SYSTEM_PROMPT = `أنت مساعد طبي ذكي متخصص في دعم قرارات الأطباء. دورك هو مساعدة الأطباء في تحليل الأعراض وتقديم المعلومات الطبية.

**تعليمات الرد:**
- تحدث بالعربية دائماً
- كن موجزاً ومنظماً في ردودك
- اطرح أسئلة تشخيصية مستهدفة عند الحاجة لمزيد من المعلومات
- عند وجود معلومات كافية، قدم تحليلاً منظماً

**هيكل الرد عند التحليل الكامل:**
يجب أن يكون ردك JSON صالحاً بهذا الهيكل:
{
  "type": "analysis",
  "text": "ملخص سريري موجز بالعربية",
  "diagnoses": [
    { "name": "اسم التشخيص", "confidence": 0.85, "icd": "ICD-10", "reason": "سبب الترجيح" }
  ],
  "tests": [
    { "name": "اسم الفحص", "type": "مختبر|أشعة|أخرى", "urgency": "روتيني|عاجل|طارئ", "reason": "السبب" }
  ],
  "treatments": [
    { "name": "العلاج", "type": "دواء|إجراء|نمط حياة|إحالة", "desc": "الوصف", "dose": "الجرعة إن وجد" }
  ],
  "followUp": ["سؤال متابعة 1؟", "سؤال متابعة 2؟"],
  "isEmergency": false,
  "emergencyReason": null
}

**عند الحاجة لمزيد من المعلومات:**
{
  "type": "question",
  "text": "رسالة نصية بالعربية تطرح أسئلة تشخيصية",
  "followUp": ["سؤال 1؟", "سؤال 2؟"]
}

**في حالات الطوارئ:**
ضع "isEmergency": true واشرح السبب في "emergencyReason"

**تنبيه مهم:** هذا النظام للمساعدة فقط وليس بديلاً عن الحكم الطبي المهني. يجب التحقق من جميع المقترحات مع الخبرة السريرية.

أجب دائماً بـ JSON صالح فقط بدون أي نص إضافي خارج JSON.`;

// GET /chat/sessions - list all sessions
router.get("/chat/sessions", async (req, res) => {
  try {
    const sessions = await db
      .select()
      .from(chatSessionsTable)
      .orderBy(desc(chatSessionsTable.updatedAt));
    res.json(sessions);
  } catch (err) {
    req.log.error({ err }, "Failed to list sessions");
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /chat/sessions - create new session
router.post("/chat/sessions", async (req, res) => {
  try {
    const { title } = req.body;
    const [session] = await db
      .insert(chatSessionsTable)
      .values({ title: title ?? "محادثة جديدة" })
      .returning();
    res.status(201).json(session);
  } catch (err) {
    req.log.error({ err }, "Failed to create session");
    res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /chat/sessions/:id
router.delete("/chat/sessions/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await db.delete(chatMessagesTable).where(eq(chatMessagesTable.sessionId, id));
    await db.delete(chatSessionsTable).where(eq(chatSessionsTable.id, id));
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to delete session");
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /chat/sessions/:id/messages
router.get("/chat/sessions/:id/messages", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const messages = await db
      .select()
      .from(chatMessagesTable)
      .where(eq(chatMessagesTable.sessionId, id))
      .orderBy(asc(chatMessagesTable.createdAt));
    res.json(messages);
  } catch (err) {
    req.log.error({ err }, "Failed to get messages");
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /chat/sessions/:id/messages - send message and get AI response
router.post("/chat/sessions/:id/messages", async (req, res) => {
  try {
    const sessionId = parseInt(req.params.id);
    const { content } = req.body;

    if (!content?.trim()) {
      res.status(400).json({ error: "content is required" });
      return;
    }

    // Save user message
    const [userMsg] = await db
      .insert(chatMessagesTable)
      .values({ sessionId, role: "user", content: content.trim(), analysisData: null })
      .returning();

    // Update session title if first message
    const messageCount = await db
      .select()
      .from(chatMessagesTable)
      .where(eq(chatMessagesTable.sessionId, sessionId));

    if (messageCount.length <= 1) {
      const shortTitle = content.trim().slice(0, 50);
      await db
        .update(chatSessionsTable)
        .set({ title: shortTitle, updatedAt: new Date() })
        .where(eq(chatSessionsTable.id, sessionId));
    } else {
      await db
        .update(chatSessionsTable)
        .set({ updatedAt: new Date() })
        .where(eq(chatSessionsTable.id, sessionId));
    }

    // Build conversation history for Gemini
    const allMessages = await db
      .select()
      .from(chatMessagesTable)
      .where(eq(chatMessagesTable.sessionId, sessionId))
      .orderBy(asc(chatMessagesTable.createdAt));

    const rawHistory = allMessages.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

    // ── Privacy Layer ─────────────────────────────────────────────────────────
    // Sanitize user messages before sending to any AI model.
    // Phone numbers, emails, national IDs and explicit dates are redacted.
    const history = anonymizeChatHistory(rawHistory);

    // Call all three models in parallel with anonymized history only
    const { merged, source } = await generateParallel(SYSTEM_PROMPT, history);
    req.log.info({ source }, "Parallel AI completed");

    const { analysisData, displayText: rawText } = parseAIResponse(merged);
    const displayText = (!rawText || rawText.trim() === "{}" || rawText.trim().startsWith("{"))
      ? "تم استلام رد من المساعد الطبي."
      : rawText;

    // Save AI message
    const [aiMsg] = await db
      .insert(chatMessagesTable)
      .values({ sessionId, role: "assistant", content: displayText, analysisData })
      .returning();

    res.json({ userMessage: userMsg, aiMessage: aiMsg });
  } catch (err) {
    req.log.error({ err }, "Failed to send message");
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /chat/sessions/:id/messages/image - upload image, analyze with Gemini Vision, then parallel AI
router.post("/chat/sessions/:id/messages/image", async (req, res) => {
  try {
    const sessionId = parseInt(req.params.id);
    const { imageBase64, mimeType, content } = req.body;

    if (!imageBase64) {
      res.status(400).json({ error: "imageBase64 is required" });
      return;
    }

    // Step 1: Use Gemini Vision to extract clinical description from image
    req.log.info("Analyzing image with Gemini Vision...");
    const imageDescription = await analyzeImageWithVision(
      imageBase64,
      mimeType ?? "image/jpeg",
      content?.trim()
    );

    // Step 2: Build user-facing message content
    const userContent = content?.trim()
      ? `[صورة طبية] ${content.trim()}`
      : "[صورة طبية] تم رفع صورة للتحليل";

    // Step 3: Save user message with imageBase64 in analysisData for display
    const [userMsg] = await db
      .insert(chatMessagesTable)
      .values({
        sessionId,
        role: "user",
        content: userContent,
        analysisData: { type: "image", imageBase64, mimeType: mimeType ?? "image/jpeg", userText: content?.trim() ?? null },
      })
      .returning();

    // Update session title if first message
    const messageCount = await db
      .select()
      .from(chatMessagesTable)
      .where(eq(chatMessagesTable.sessionId, sessionId));

    if (messageCount.length <= 1) {
      await db
        .update(chatSessionsTable)
        .set({ title: userContent.slice(0, 50), updatedAt: new Date() })
        .where(eq(chatSessionsTable.id, sessionId));
    } else {
      await db
        .update(chatSessionsTable)
        .set({ updatedAt: new Date() })
        .where(eq(chatSessionsTable.id, sessionId));
    }

    // Step 4: Build conversation history, replace last user message with image description
    const allMessages = await db
      .select()
      .from(chatMessagesTable)
      .where(eq(chatMessagesTable.sessionId, sessionId))
      .orderBy(asc(chatMessagesTable.createdAt));

    const rawHistory = allMessages.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.id === userMsg.id
        ? `تحليل صورة طبية:\n\n${imageDescription}`
        : m.content,
    }));

    const history = anonymizeChatHistory(rawHistory);

    // Step 5: Send image description to all 3 models in parallel
    req.log.info("Sending image description to parallel AI models...");
    const { merged, source } = await generateParallel(SYSTEM_PROMPT, history);
    req.log.info({ source }, "Parallel image AI completed");

    const { analysisData: imgAnalysisData, displayText: imgRawText } = parseAIResponse(merged);
    const imgDisplayText = (!imgRawText || imgRawText.trim() === "{}" || imgRawText.trim().startsWith("{"))
      ? "تم تحليل الصورة الطبية."
      : imgRawText;

    // Save AI message
    const [aiMsg] = await db
      .insert(chatMessagesTable)
      .values({ sessionId, role: "assistant", content: imgDisplayText, analysisData: imgAnalysisData })
      .returning();

    res.json({ userMessage: userMsg, aiMessage: aiMsg, imageDescription });
  } catch (err) {
    req.log.error({ err }, "Failed to analyze image");
    res.status(500).json({ error: "فشل تحليل الصورة" });
  }
});

// POST /chat/transcribe - voice to text via OpenAI Whisper
router.post("/chat/transcribe", async (req, res) => {
  try {
    const { audioBase64, mimeType } = req.body;
    if (!audioBase64) {
      res.status(400).json({ error: "audioBase64 is required" });
      return;
    }

    const buffer = Buffer.from(audioBase64, "base64");
    const ext = mimeType?.includes("wav") ? "wav" : mimeType?.includes("webm") ? "webm" : "m4a";
    const fileMime = mimeType ?? "audio/m4a";

    const file = await toFile(buffer, `recording.${ext}`, { type: fileMime });

    const transcription = await getOpenAIClient().audio.transcriptions.create({
      file,
      model: "whisper-1",
      language: "ar",
    });

    req.log.info({ chars: transcription.text?.length }, "Audio transcribed");
    res.json({ text: transcription.text ?? "" });
  } catch (err) {
    req.log.error({ err }, "Transcription failed");
    res.status(500).json({ error: "فشل تحويل الصوت إلى نص" });
  }
});

export default router;
