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
    // First try direct parse after stripping code fences
    const stripped = text.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim();
    try {
      return JSON.parse(stripped);
    } catch {
      // If that fails, extract JSON object between first { and last }
      const start = stripped.indexOf("{");
      const end = stripped.lastIndexOf("}");
      if (start !== -1 && end > start) {
        return JSON.parse(stripped.slice(start, end + 1));
      }
      return null;
    }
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

  if (geminiResult.status === "rejected") {
    console.error("[parallel-ai] Gemini failed:", geminiResult.reason);
  }
  if (openaiResult.status === "rejected") {
    console.error("[parallel-ai] OpenAI failed:", openaiResult.reason);
  }
  if (groqResult.status === "rejected") {
    console.error("[parallel-ai] Groq failed:", groqResult.reason);
  }

  const geminiText = geminiResult.status === "fulfilled" && geminiText_valid(geminiResult.value) ? geminiResult.value : null;
  const openaiText = openaiResult.status === "fulfilled" && geminiText_valid(openaiResult.value) ? openaiResult.value : null;
  const groqText   = groqResult.status   === "fulfilled" && geminiText_valid(groqResult.value)   ? groqResult.value   : null;

  const geminiData = geminiText ? tryParseJSON(geminiText) : null;
  const openaiData = openaiText ? tryParseJSON(openaiText) : null;
  const groqData   = groqText   ? tryParseJSON(groqText)   : null;

  // Only count as valid if the JSON has a meaningful type field
  const validParsed = [geminiData, openaiData, groqData].filter(
    (d) => d && (d.type === "analysis" || d.type === "question")
  );
  const validCount = validParsed.length;

  console.log(`[parallel-ai] gemini=${geminiText ? "ok" : "null"} openai=${openaiText ? "ok" : "null"} groq=${groqText ? "ok" : "null"} validCount=${validCount}`);

  if (validCount >= 2) {
    const merged = computeConsensusReport([geminiData, openaiData, groqData]);
    return {
      gemini: geminiText,
      openai: openaiText,
      groq:   groqText,
      merged: JSON.stringify(merged),
      source: "merged",
    };
  }

  // Single valid model fallback — prefer the one with real JSON
  const bestText = validParsed.length === 1
    ? (geminiData && (geminiData.type === "analysis" || geminiData.type === "question") ? geminiText
      : openaiData && (openaiData.type === "analysis" || openaiData.type === "question") ? openaiText
      : groqText)
    : (geminiText ?? openaiText ?? groqText ?? null);

  const source: ParallelAIResult["source"] =
    geminiText && (geminiData?.type === "analysis" || geminiData?.type === "question") ? "gemini"
    : openaiText && (openaiData?.type === "analysis" || openaiData?.type === "question") ? "openai"
    : groqText && (groqData?.type === "analysis" || groqData?.type === "question") ? "groq"
    : geminiText ? "gemini" : openaiText ? "openai" : "groq";

  return {
    gemini: geminiText,
    openai: openaiText,
    groq:   groqText,
    merged: bestText ?? "{}",
    source,
  };
}

function geminiText_valid(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text.trim();
  return t.length > 2; // not empty string or "{}"
}
