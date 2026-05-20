import OpenAI from "openai";

if (!process.env.GROQ_API_KEY) {
  throw new Error("GROQ_API_KEY must be set.");
}

const groqClient = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
});

export async function groqGenerateText(
  systemPrompt: string,
  userMessages: Array<{ role: "user" | "assistant"; content: string }>
): Promise<string> {
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
    ...userMessages.map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
  ];

  const response = await groqClient.chat.completions.create({
    model: "llama-3.3-70b-versatile",
    messages,
    response_format: { type: "json_object" },
    max_tokens: 4096,
  });

  return response.choices[0]?.message?.content ?? "{}";
}
