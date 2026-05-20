/**
 * Similarity Selection Algorithm
 *
 * Groups similar items across AI model responses using Jaccard token similarity,
 * scores them by consensus (how many models agreed), and returns a ranked list
 * with the best representative from each group.
 */

const SIMILARITY_THRESHOLD = 0.35;

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text: string): Set<string> {
  return new Set(normalizeText(text).split(" ").filter((t) => t.length > 2));
}

function jaccardSimilarity(a: string, b: string): number {
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return intersection / union;
}

function getItemName(item: unknown): string {
  if (typeof item === "object" && item !== null) {
    const obj = item as Record<string, unknown>;
    return String(obj.name ?? obj.title ?? obj.text ?? "");
  }
  return String(item ?? "");
}

function pickBestRepresentative(
  group: Array<{ item: unknown; modelIndex: number; confidence?: number }>
): unknown {
  // Prefer item from model with highest confidence if available, else first
  let best = group[0];
  for (const entry of group) {
    const entryConf = (entry.item as Record<string, unknown>)?.confidence as number ?? 0;
    const bestConf = (best.item as Record<string, unknown>)?.confidence as number ?? 0;
    if (entryConf > bestConf) best = entry;
  }
  // Attach consensus metadata to the representative
  const rep = structuredClone(best.item) as Record<string, unknown>;
  rep._consensus = {
    score: group.length,
    models: group.map((g) => ["gemini", "openai", "groq"][g.modelIndex] ?? `model${g.modelIndex}`),
    agreedByAll: group.length === 3,
    agreedByMajority: group.length >= 2,
  };
  return rep;
}

interface ScoredGroup {
  representative: unknown;
  consensusScore: number;
  agreedByAll: boolean;
}

function groupSimilarItems(allArrays: Array<unknown[]>): ScoredGroup[] {
  type Entry = { item: unknown; modelIndex: number };
  const flat: Entry[] = [];

  for (let i = 0; i < allArrays.length; i++) {
    for (const item of allArrays[i]) {
      flat.push({ item, modelIndex: i });
    }
  }

  const groups: Entry[][] = [];
  const used = new Set<number>();

  for (let i = 0; i < flat.length; i++) {
    if (used.has(i)) continue;
    const group: Entry[] = [flat[i]];
    used.add(i);
    const nameA = getItemName(flat[i].item);

    for (let j = i + 1; j < flat.length; j++) {
      if (used.has(j)) continue;
      // Don't group two items from the same model
      if (flat[j].modelIndex === flat[i].modelIndex) continue;
      // Already have an item from this model in the group
      if (group.some((g) => g.modelIndex === flat[j].modelIndex)) continue;

      const nameB = getItemName(flat[j].item);
      const sim = jaccardSimilarity(nameA, nameB);
      if (sim >= SIMILARITY_THRESHOLD) {
        group.push(flat[j]);
        used.add(j);
      }
    }
    groups.push(group);
  }

  const scored: ScoredGroup[] = groups.map((group) => ({
    representative: pickBestRepresentative(group),
    consensusScore: group.length,
    agreedByAll: group.length >= 3,
  }));

  // Sort: items agreed by all models first, then by majority, then singles
  scored.sort((a, b) => b.consensusScore - a.consensusScore);
  return scored;
}

export function selectSimilarItems(allArrays: Array<unknown[]>): unknown[] {
  const valid = allArrays.filter((a) => a && a.length > 0);
  if (valid.length === 0) return [];
  if (valid.length === 1) return valid[0];

  const groups = groupSimilarItems(allArrays);
  return groups.map((g) => g.representative);
}

export function computeConsensusReport(
  allResults: Array<Record<string, unknown> | null>
): Record<string, unknown> {
  const valid = allResults.filter((r): r is Record<string, unknown> => r !== null);
  const modelCount = valid.length;

  const getArrays = (key: string) =>
    valid.map((r) => (r[key] as unknown[]) ?? []);

  const diagnoses = selectSimilarItems(getArrays("differentialDiagnoses").concat([getArrays("diagnoses").flat()]));
  const tests = selectSimilarItems(getArrays("suggestedTests").concat([getArrays("tests").flat()]));
  const treatments = selectSimilarItems(getArrays("treatments"));
  const followUpRaw = valid.map((r) => ((r.followUpQuestions ?? r.followUp ?? []) as string[]));
  const followUp = selectSimilarItems(followUpRaw.map((f) => f));

  const isEmergency = valid.some((r) => !!r.isEmergency);
  const emergencyAgreement = valid.filter((r) => !!r.isEmergency).length;

  const base = valid[0];

  return {
    ...base,
    differentialDiagnoses: diagnoses,
    suggestedTests: tests,
    treatments,
    followUpQuestions: followUp,
    diagnoses,
    tests,
    followUp,
    isEmergency,
    emergencyReason: isEmergency
      ? valid.find((r) => r.emergencyReason)?.emergencyReason ?? null
      : null,
    summary: base.summary ?? valid[1]?.summary ?? "",
    text: base.text ?? valid[1]?.text ?? "",
    _consensus: {
      modelsUsed: modelCount,
      emergencyAgreement,
      similarityThreshold: SIMILARITY_THRESHOLD,
      algorithm: "jaccard-token-overlap",
    },
  };
}
