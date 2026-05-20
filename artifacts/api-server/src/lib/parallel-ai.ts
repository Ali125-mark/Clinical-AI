import { generateText as geminiGenerateText } from "./gemini";
import { openaiGenerateText } from "./openai";
import { groqGenerateText } from "./groq";
import { computeConsensusReport } from "./similarity";

export interface ParallelAIResult {
  gemini: string | null;
  openai: string | null;
  groq: string | null;
  merged: string;
  source: "gemini" | "openai" | "groq" | "merged";
}

function tryParseJSON(text: string): Record<string, unknown> | null {
  try {
    const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

export async function generateParallel(
  systemPrompt: string,
  userMessages: Array<{ role: "user" | "assistant"; content: string }>
): Promise<ParallelAIResult> {
  const [geminiResult, openaiResult, groqResult] = await Promise.allSettled([
    geminiGenerateText(systemPrompt, userMessages),
    openaiGenerateText(systemPrompt, userMessages),
    groqGenerateText(systemPrompt, userMessages),
  ]);

  const geminiText = geminiResult.status === "fulfilled" ? geminiResult.value : null;
  const openaiText = openaiResult.status === "fulfilled" ? openaiResult.value : null;
  const groqText   = groqResult.status   === "fulfilled" ? groqResult.value   : null;

  const geminiData = geminiText ? tryParseJSON(geminiText) : null;
  const openaiData = openaiText ? tryParseJSON(openaiText) : null;
  const groqData   = groqText   ? tryParseJSON(groqText)   : null;

  const validCount = [geminiData, openaiData, groqData].filter(Boolean).length;

  if (validCount >= 2) {
    // Run similarity-based consensus selection across all model outputs
    const merged = computeConsensusReport([geminiData, openaiData, groqData]);
    return {
      gemini: geminiText,
      openai: openaiText,
      groq:   groqText,
      merged: JSON.stringify(merged),
      source: "merged",
    };
  }

  // Fallback: use whichever single model responded
  const fallbackText = geminiText ?? openaiText ?? groqText ?? "{}";
  const source = geminiText ? "gemini" : openaiText ? "openai" : "groq";
  return {
    gemini: geminiText,
    openai: openaiText,
    groq:   groqText,
    merged: fallbackText,
    source,
  };
}
