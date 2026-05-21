import { GoogleGenerativeAI } from "@google/generative-ai";

const MODEL_FALLBACK_ORDER = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
];

function getClient(): GoogleGenerativeAI {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not set.");
  }
  return new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
}

async function generateWithFallback(
  fn: (modelName: string) => Promise<string>
): Promise<string> {
  let lastError: unknown;
  for (const modelName of MODEL_FALLBACK_ORDER) {
    try {
      return await fn(modelName);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 429 || status === 404) {
        console.warn(`[gemini] model ${modelName} unavailable (${status}), trying next...`);
        lastError = err;
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

export async function generateText(
  systemPrompt: string,
  userMessages: Array<{ role: "user" | "assistant"; content: string }>
): Promise<string> {
  const genAI = getClient();

  return generateWithFallback(async (modelName) => {
    const model = genAI.getGenerativeModel({
      model: modelName,
      systemInstruction: systemPrompt,
    });

    const history = userMessages.slice(0, -1).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    const lastMessage = userMessages[userMessages.length - 1]?.content ?? "";
    const chat = model.startChat({ history });
    const result = await chat.sendMessage(lastMessage);
    return result.response.text();
  });
}

export async function transcribeAudio(
  audioBase64: string,
  mimeType: string
): Promise<string> {
  const genAI = getClient();

  return generateWithFallback(async (modelName) => {
    const model = genAI.getGenerativeModel({ model: modelName });
    const result = await model.generateContent([
      { inlineData: { data: audioBase64, mimeType } },
      { text: "Please transcribe this audio accurately. Return only the transcribed text in Arabic, with no extra explanation." },
    ]);
    return result.response.text();
  });
}

export async function analyzeImageWithVision(
  imageBase64: string,
  mimeType: string,
  userText?: string
): Promise<string> {
  const genAI = getClient();

  const prompt = `أنت خبير طبي متخصص في تحليل الصور الطبية والسريرية.

قم بتحليل هذه الصورة الطبية بدقة عالية وأعطني وصفاً سريرياً تفصيلياً يشمل:
1. نوع الصورة (أشعة سينية، MRI، CT، صورة جلدية، إلخ)
2. المنطقة التشريحية الظاهرة
3. أي ملاحظات أو شذوذات واضحة
4. الخصائص الكمية إن وجدت (الحجم، الكثافة، الشكل)
5. التشخيصات المحتملة بناءً على الصورة

${userText ? `ملاحظة الطبيب: ${userText}` : ""}

أجب بالعربية وبأسلوب طبي دقيق.`;

  return generateWithFallback(async (modelName) => {
    const model = genAI.getGenerativeModel({ model: modelName });
    const result = await model.generateContent([
      { inlineData: { data: imageBase64, mimeType } },
      { text: prompt },
    ]);
    return result.response.text();
  });
}
