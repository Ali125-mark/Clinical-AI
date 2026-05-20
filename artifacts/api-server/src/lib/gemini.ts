import { GoogleGenerativeAI } from "@google/generative-ai";

function getClient(): GoogleGenerativeAI {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not set.");
  }
  return new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
}

export async function generateText(systemPrompt: string, userMessages: Array<{ role: "user" | "assistant"; content: string }>): Promise<string> {
  const genAI = getClient();
  const model = genAI.getGenerativeModel({
    model: "gemini-2.0-flash-lite",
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
}

/**
 * Transcribe audio using Gemini.
 */
export async function transcribeAudio(
  audioBase64: string,
  mimeType: string
): Promise<string> {
  const genAI = getClient();
  const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash-lite" });

  const result = await model.generateContent([
    {
      inlineData: {
        data: audioBase64,
        mimeType: mimeType,
      },
    },
    { text: "Please transcribe this audio accurately. Return only the transcribed text in Arabic, with no extra explanation." },
  ]);

  return result.response.text();
}

/**
 * Analyze a medical image using Gemini Vision.
 * Returns a detailed clinical description to be passed to all AI models.
 */
export async function analyzeImageWithVision(
  imageBase64: string,
  mimeType: string,
  userText?: string
): Promise<string> {
  const genAI = getClient();
  const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash-lite" });

  const prompt = `أنت خبير طبي متخصص في تحليل الصور الطبية والسريرية.

قم بتحليل هذه الصورة الطبية بدقة عالية وأعطني وصفاً سريرياً تفصيلياً يشمل:
1. نوع الصورة (أشعة سينية، MRI، CT، صورة جلدية، إلخ)
2. المنطقة التشريحية الظاهرة
3. أي ملاحظات أو شذوذات واضحة
4. الخصائص الكمية إن وجدت (الحجم، الكثافة، الشكل)
5. التشخيصات المحتملة بناءً على الصورة

${userText ? `ملاحظة الطبيب: ${userText}` : ""}

أجب بالعربية وبأسلوب طبي دقيق. هذا الوصف سيُستخدم لاحقاً من قِبل نماذج AI أخرى لتحليل الحالة.`;

  const result = await model.generateContent([
    {
      inlineData: {
        data: imageBase64,
        mimeType: mimeType,
      },
    },
    { text: prompt },
  ]);

  return result.response.text();
}
