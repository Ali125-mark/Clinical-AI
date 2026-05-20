import { generateText as geminiGenerateText } from "./gemini";

export interface ParallelAIResult {
  gemini: string | null;
  openai: string | null;
  groq: string | null;
  merged: string;
  source: "gemini" | "openai" | "groq" | "merged";
}

export async function generateParallel(
  systemPrompt: string,
  userMessages: Array<{ role: "user" | "assistant"; content: string }>
): Promise<ParallelAIResult> {
  const text = await geminiGenerateText(systemPrompt, userMessages);

  return {
    gemini: text,
    openai: null,
    groq: null,
    merged: text ?? "{}",
    source: "gemini",
  };
}
