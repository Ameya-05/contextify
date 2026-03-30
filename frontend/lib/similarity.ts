/**
 * NLP Similarity Engine
 *
 * Architecture:
 *   Primary   → Python FAISS backend (faiss_service.py) — accurate rank
 *   Fallback  → HuggingFace hybrid embeddings + in-process ranking
 *               (used when FAISS service is unreachable)
 *
 * Embedding strategy — 4-leg WEIGHTED hybrid
 * MUST be character-for-character identical to generate_100k_vocab.py / faiss_service.py:
 *   A  fmtRaw(w)         wt=1  bare word
 *   B  fmtFunctional(w)  wt=2  functional/causal language  <- key fix
 *   C  fmtOntological(w) wt=1  category/type language
 *   D  fmtPerceptual(w)  wt=1  visual/sensory language
 *   final = L2_norm( (A + 2B + C + D) / 5 )
 *
 * Rank semantics:
 *   HIGH similarity  →  LOW rank   (rank 1 = most similar to secret word)
 *   LOW  similarity  →  HIGH rank  (rank 50000 = least similar)
 *   Exact match → isWin = true, handled in route.ts
 */

import { InferenceClient } from "@huggingface/inference";
import { WORD_LIST as VOCABULARY } from "@/lib/words";

// ─── FAISS service URL ────────────────────────────────────────────────────────
const FAISS_SERVICE_URL = process.env.FAISS_SERVICE_URL?.replace(/\/$/, "") ?? "";
const HF_MODEL          = "BAAI/bge-large-en-v1.5";

// ─── Input formatters ─────────────────────────────────────────────────────────
// ⚠  Character-for-character identical to fmt_raw / fmt_functional /
//    fmt_ontological / fmt_perceptual in generate_100k_vocab.py + faiss_service.py.
//    Any mismatch invalidates dot-product similarity against the FAISS index.

function fmtRaw(word: string): string {
  return word.toLowerCase().trim();
}

function fmtFunctional(word: string): string {
  const w = word.toLowerCase().trim();
  return `${w} is used to perform actions, causes effects, works by a mechanism, and is functionally related to its purpose and domain`;
}

function fmtOntological(word: string): string {
  const w = word.toLowerCase().trim();
  return `${w} is a type of object, creature, place, substance, or concept in the real world`;
}

function fmtPerceptual(word: string): string {
  const w = word.toLowerCase().trim();
  return `${w} in visual, physical, and sensory context`;
}

// ─── Math helpers ─────────────────────────────────────────────────────────────

function l2Normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return norm === 0 ? vec : vec.map((v) => v / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

// ─── HuggingFace raw embedding call ──────────────────────────────────────────

async function fetchEmbeddings(texts: string[]): Promise<number[][]> {
  const hfToken = process.env.HUGGINGFACE_API_TOKEN || process.env.HF_TOKEN;
  const client  = new InferenceClient(hfToken);
  const result  = await client.featureExtraction({ model: HF_MODEL, inputs: texts });

  if (!Array.isArray(result) || !Array.isArray(result[0])) {
    throw new Error(`Unexpected HF response: ${JSON.stringify(result).slice(0, 200)}`);
  }

  // Shape [n, seq_len, dim] → mean-pool
  if (Array.isArray((result as unknown as number[][][])[0][0])) {
    return (result as unknown as number[][][]).map((token) => {
      const dim  = token[0].length;
      const mean = new Array<number>(dim).fill(0);
      for (const vec of token) for (let j = 0; j < dim; j++) mean[j] += vec[j];
      return l2Normalize(mean.map((v) => v / token.length));
    });
  }

  // Shape [n, dim]
  return (result as number[][]).map(l2Normalize);
}

// ─── 4-leg weighted hybrid embedding ─────────────────────────────────────────
// Mirrors Python hybrid_embed() in generate_100k_vocab.py / faiss_service.py.
// Weights: A=1, B=2, C=1, D=1  ->  sum/5 then L2-renormalise.
// ALL embeddings (vocab, target, guesses) MUST use this function.

async function hybridEmbed(words: string[]): Promise<number[][]> {
  const [embsA, embsB, embsC, embsD] = await Promise.all([
    fetchEmbeddings(words.map(fmtRaw)),
    fetchEmbeddings(words.map(fmtFunctional)),
    fetchEmbeddings(words.map(fmtOntological)),
    fetchEmbeddings(words.map(fmtPerceptual)),
  ]);

  return embsA.map((vecA, i) => {
    // Weighted: B counts twice
    const avg = vecA.map((v, j) =>
      (v + 2 * embsB[i][j] + embsC[i][j] + embsD[i][j]) / 5
    );
    return l2Normalize(avg);
  });
}

async function hybridEmbedInBatches(
  words: string[],
  batchSize = 12,   // 4 API calls per batch — keep batches small
): Promise<number[][]> {
  const results: number[][] = [];
  for (let i = 0; i < words.length; i += batchSize) {
    results.push(...(await hybridEmbed(words.slice(i, i + batchSize))));
  }
  return results;
}

// ─── Primary path: FAISS service ─────────────────────────────────────────────

async function rankViaFaissService(
  guess: string,
  secretWord: string,
): Promise<{ rank: number; similarity: number; vocab_size: number }> {
  const res = await fetch(`${FAISS_SERVICE_URL}/rank`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ guess, secret_word: secretWord }),
    signal:  AbortSignal.timeout(8_000),
  });

  if (!res.ok) {
    throw new Error(`FAISS service ${res.status}: ${await res.text().catch(() => "")}`);
  }

  const data = await res.json() as {
    rank: number; similarity: number; vocab_size: number; guess: string;
  };
  return { rank: data.rank, similarity: data.similarity, vocab_size: data.vocab_size };
}

// ─── Fallback: deterministic similarity → rank curve ─────────────────────────
// Used only when FAISS service is unreachable.
// HIGH similarity → LOW rank (always).
// Calibrated against BGE-large cosine distribution over 50k vocab.

function deterministicRankFromSimilarity(sim: number, vocabSize = 50_000): number {
  const s = Math.max(0, Math.min(1, sim));
  // [floor, rankMin, rankMax]
  const table: [number, number, number][] = [
    [0.92,     1,       5],
    [0.82,     6,      50],
    [0.70,    51,     300],
    [0.55,   301,   2_000],
    [0.40, 2_001,  10_000],
    [0.25, 10_001, 30_000],
    [0.00, 30_001, vocabSize],
  ];

  for (let idx = 0; idx < table.length; idx++) {
    const [floor, rankMin, rankMax] = table[idx];
    if (s >= floor) {
      const nextFloor = table[idx + 1]?.[0] ?? 0;
      const span      = floor - nextFloor || 1;
      const t         = (s - floor) / (nextFloor - floor || 1);
      return Math.max(rankMin, Math.min(rankMax,
        Math.round(rankMin + Math.abs(t) * (rankMax - rankMin))
      ));
    }
  }
  return vocabSize;
}

async function rankViaHuggingFace(
  guess: string,
  secretWord: string,
): Promise<{ rank: number; similarity: number; vocab_size: number }> {
  const [guessEmb, secretEmb] = await hybridEmbed([guess, secretWord]);
  const similarity = Math.max(0, cosineSimilarity(guessEmb, secretEmb));
  return { rank: deterministicRankFromSimilarity(similarity), similarity, vocab_size: 50_000 };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Main entry point — FAISS service (accurate) with HuggingFace fallback.
 * HIGH similarity → LOW rank.
 */
export async function getWordRank(
  guess: string,
  secretWord: string,
): Promise<{ rank: number; similarity: number; vocab_size: number }> {
  if (FAISS_SERVICE_URL) {
    try {
      const result = await rankViaFaissService(guess, secretWord);
      console.log(`[rank/faiss] "${guess}" vs "${secretWord}" → rank=${result.rank} sim=${result.similarity.toFixed(4)}`);
      return result;
    } catch (err) {
      console.warn(`[rank/faiss] unavailable, falling back to HF: ${err}`);
    }
  }

  try {
    const result = await rankViaHuggingFace(guess, secretWord);
    console.log(`[rank/hf] "${guess}" vs "${secretWord}" → rank=${result.rank} sim=${result.similarity.toFixed(4)}`);
    return result;
  } catch (err) {
    console.error(`[rank/hf] failed: ${err}`);
    return { rank: 99_999, similarity: 0, vocab_size: 50_000 };
  }
}

/**
 * Called by create-room/route.ts at room creation.
 * Triggers FAISS /precompute (or in-process fallback).
 * Returns { rank_map_size, cached }.
 */
export async function buildWordRanks(
  secretWord: string,
): Promise<{ rank_map_size: number; cached: boolean }> {
  if (FAISS_SERVICE_URL) {
    try {
      const res = await fetch(`${FAISS_SERVICE_URL}/precompute`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ secret_word: secretWord }),
        signal:  AbortSignal.timeout(60_000),
      });

      if (res.ok) {
        const data = await res.json() as { ranks: Record<string, number>; vocab_size: number };
        const size = Object.keys(data.ranks).length;
        console.log(`[buildWordRanks/faiss] ${size} words ranked for "${secretWord}"`);
        return { rank_map_size: size, cached: true };
      }

      console.warn(`[buildWordRanks/faiss] ${res.status}: ${await res.text().catch(() => "")}`);
    } catch (err) {
      console.warn(`[buildWordRanks/faiss] unavailable, falling back to HF: ${err}`);
    }
  }

  const ranks = await _buildRanksInProcess(secretWord, VOCABULARY);
  return { rank_map_size: Object.keys(ranks).length, cached: false };
}

async function _buildRanksInProcess(
  secretWord: string,
  vocabulary: string[],
): Promise<Record<string, number>> {
  const all   = await hybridEmbedInBatches([secretWord, ...vocabulary]);
  const secEmb = all[0];
  const scored = vocabulary.map((word, i) => ({
    word,
    similarity: cosineSimilarity(secEmb, all[i + 1]),
  }));
  scored.sort((a, b) => b.similarity - a.similarity);
  const ranks: Record<string, number> = {};
  scored.forEach(({ word }, idx) => { ranks[word] = idx + 1; });
  return ranks;
}

export async function getDynamicTargetSimilarity(
  guess: string,
  secretWord: string,
): Promise<number> {
  const [g, s] = await hybridEmbed([guess, secretWord]);
  return Math.max(0, cosineSimilarity(g, s));
}

// ─── UI helpers ───────────────────────────────────────────────────────────────

export function getRankLabel(rank: number): string {
  if (rank === 0)   return "🎉 YOU GOT IT!";
  if (rank <= 5)    return "🔥 Scorching hot!";
  if (rank <= 15)   return "♨️ Very hot";
  if (rank <= 50)   return "🌡️ Hot";
  if (rank <= 150)  return "☀️ Warm";
  if (rank <= 300)  return "🌤️ Lukewarm";
  if (rank <= 500)  return "🌥️ Cool";
  if (rank <= 700)  return "❄️ Cold";
  return "🧊 Freezing";
}

export function getRankColor(rank: number): string {
  if (rank === 0)   return "text-yellow-300 bg-yellow-900/40 border-yellow-500";
  if (rank <= 5)    return "text-red-300 bg-red-900/40 border-red-500";
  if (rank <= 15)   return "text-orange-300 bg-orange-900/40 border-orange-500";
  if (rank <= 50)   return "text-amber-300 bg-amber-900/40 border-amber-500";
  if (rank <= 150)  return "text-yellow-300 bg-yellow-900/30 border-yellow-600";
  if (rank <= 300)  return "text-lime-300 bg-lime-900/30 border-lime-600";
  if (rank <= 500)  return "text-cyan-300 bg-cyan-900/30 border-cyan-600";
  if (rank <= 700)  return "text-blue-300 bg-blue-900/30 border-blue-600";
  return "text-slate-400 bg-slate-800/50 border-slate-600";
}