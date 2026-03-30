"""
faiss_service.py  –  FastAPI backend for Contexto-like word ranking

Endpoints:
  POST /rank          { guess, secret_word }  →  { rank, similarity, vocab_size, from_cache }
  POST /precompute    { secret_word }          →  { ranks: {word: rank}, vocab_size, cached }
  GET  /health                                 →  { status, vocab_size, cached_words, model }

Embedding strategy — 4-leg WEIGHTED hybrid (MUST match generate_100k_vocab.py):
  A  fmt_raw(w)         wt=1  bare word
  B  fmt_functional(w)  wt=2  functional/causal language  <- key fix
  C  fmt_ontological(w) wt=1  category/type language
  D  fmt_perceptual(w)  wt=1  visual/sensory language
  final = L2_norm( (A + 2B + C + D) / 5 )

Ranking (no duplicates):
  /precompute builds full rank map with epsilon tie-breaking, caches in memory.
  /rank does O(1) dict lookup from that cache.
  HIGH similarity → LOW rank   (rank 1 = most similar)
  LOW  similarity → HIGH rank  (rank N = least similar)

Run:
  uvicorn faiss_service:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import faiss
import numpy as np
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sentence_transformers import SentenceTransformer

# ─── Config ───────────────────────────────────────────────────────────────────

MODEL_NAME = "BAAI/bge-large-en-v1.5"
VOCAB_FILE = Path("./vocab_100k.json")
INDEX_FILE = Path("./vocab_index.faiss")
BATCH_SIZE = 256

# ─── Startup ──────────────────────────────────────────────────────────────────

print(f"Loading model: {MODEL_NAME} …")
_model: SentenceTransformer = SentenceTransformer(MODEL_NAME)

print(f"Loading vocabulary: {VOCAB_FILE} …")
with open(VOCAB_FILE, encoding="utf-8") as f:
    VOCAB: list[str] = json.load(f)

VOCAB_SET: set[str] = set(VOCAB)

print(f"Loading FAISS index: {INDEX_FILE} …")
_index: faiss.IndexFlatIP = faiss.read_index(str(INDEX_FILE))

assert _index.ntotal == len(VOCAB), (
    f"FAISS index size ({_index.ntotal}) != vocab size ({len(VOCAB)}). "
    "Rebuild with generate_100k_vocab.py."
)
print(f"Ready — vocab_size={len(VOCAB)}, embedding_dim={_index.d}")

# ─── In-memory rank cache ─────────────────────────────────────────────────────
_rank_cache: dict[str, dict[str, int]] = {}

# ─── Embedding helpers ────────────────────────────────────────────────────────
# ⚠  ALL FOUR format functions must be character-for-character identical to
#    generate_100k_vocab.py.  Any difference invalidates dot-product similarity.

def fmt_raw(word: str) -> str:
    return word.lower().strip()

def fmt_functional(word: str) -> str:
    w = word.lower().strip()
    return (f"{w} is used to perform actions, causes effects, "
            f"works by a mechanism, and is functionally related to its purpose and domain")

def fmt_ontological(word: str) -> str:
    w = word.lower().strip()
    return f"{w} is a type of object, creature, place, substance, or concept in the real world"

def fmt_perceptual(word: str) -> str:
    w = word.lower().strip()
    return f"{w} in visual, physical, and sensory context"


def hybrid_embed(words: list[str]) -> np.ndarray:
    """
    4-leg weighted hybrid — mirrors generate_100k_vocab.py exactly.
    Weights: A=1, B=2, C=1, D=1  ->  sum / 5 then L2-renormalise.
    Returns float32 (len(words), dim), each row L2-normalised.
    """
    def enc(texts: list[str]) -> np.ndarray:
        return _model.encode(
            texts, batch_size=BATCH_SIZE,
            normalize_embeddings=True, show_progress_bar=False,
        ).astype(np.float64)

    emb_a = enc([fmt_raw(w)         for w in words])   # wt 1
    emb_b = enc([fmt_functional(w)  for w in words])   # wt 2 (key fix)
    emb_c = enc([fmt_ontological(w) for w in words])   # wt 1
    emb_d = enc([fmt_perceptual(w)  for w in words])   # wt 1

    combined = (emb_a + 2.0 * emb_b + emb_c + emb_d) / 5.0
    norms    = np.linalg.norm(combined, axis=1, keepdims=True)
    norms    = np.where(norms == 0, 1.0, norms)
    return (combined / norms).astype("float32")


# ─── Core ranking ─────────────────────────────────────────────────────────────

def _build_rank_map(secret_word: str) -> dict[str, int]:
    """
    Strictly-unique 1-based rank map for every VOCAB word relative to secret_word.

    Steps:
      1. Embed secret_word with hybrid_embed() (same as index build).
      2. FAISS search → cosine similarities over all vocab, sorted desc.
      3. Promote to float64, add per-position epsilon (fixed seed).
         Epsilon (~1e-6) << real similarity gaps (~1e-3): order preserved,
         ties guaranteed broken.
      4. Re-argsort → strictly unique positions.
      5. rank = position + 1.
    """
    secret_emb = hybrid_embed([secret_word])   # (1, dim)
    k          = len(VOCAB)

    raw_sims, raw_idxs = _index.search(secret_emb, k)
    sims = raw_sims[0].astype(np.float64)
    idxs = raw_idxs[0]

    # Epsilon tie-breaking — fixed seed → same result on every server restart
    rng    = np.random.default_rng(seed=42)
    sims  += rng.uniform(0, 1e-6, size=k)

    order       = np.argsort(-sims)    # descending
    sorted_idxs = idxs[order]

    rank_map: dict[str, int] = {}
    for rank, vocab_pos in enumerate(sorted_idxs, start=1):
        rank_map[VOCAB[int(vocab_pos)]] = rank

    # Debug log
    target_rank = rank_map.get(secret_word, "OOV")
    print(f"\n[precompute] '{secret_word}' target_rank={target_rank}")
    print("[precompute] Top 10:")
    for i in range(min(10, k)):
        print(f"  {i+1:>3}. {VOCAB[int(sorted_idxs[i])]}")

    # Hard assertions — crash loudly if something is broken
    all_ranks = list(rank_map.values())
    assert len(set(all_ranks)) == len(all_ranks), "BUG: duplicate ranks!"
    assert len(all_ranks) == k,                   "BUG: incomplete rank map!"

    return rank_map


# ─── FastAPI ──────────────────────────────────────────────────────────────────

app = FastAPI(title="Contexto FAISS Ranking Service")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class RankRequest(BaseModel):
    guess:       str
    secret_word: str

class RankResponse(BaseModel):
    rank:       int
    similarity: float
    vocab_size: int
    guess:      str
    from_cache: bool

class PrecomputeRequest(BaseModel):
    secret_word: str

class PrecomputeResponse(BaseModel):
    ranks:      dict[str, int]
    vocab_size: int
    cached:     bool


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status":       "ok",
        "vocab_size":   len(VOCAB),
        "cached_words": list(_rank_cache.keys()),
        "model":        MODEL_NAME,
    }


@app.post("/precompute", response_model=PrecomputeResponse)
def precompute(req: PrecomputeRequest) -> PrecomputeResponse:
    """Build and cache full rank map for a secret word. Call once at room creation."""
    sw = req.secret_word.lower().strip()
    if sw in _rank_cache:
        print(f"[precompute] cache hit: '{sw}'")
        return PrecomputeResponse(ranks=_rank_cache[sw], vocab_size=len(VOCAB), cached=True)

    rank_map = _build_rank_map(sw)
    _rank_cache[sw] = rank_map
    return PrecomputeResponse(ranks=rank_map, vocab_size=len(VOCAB), cached=False)


@app.post("/rank", response_model=RankResponse)
def get_rank(req: RankRequest) -> RankResponse:
    """
    Return unique rank for `guess` vs `secret_word`.
    Fast path (cache hit):  O(1) dict lookup.
    Slow path (cache miss): build rank map, cache, then lookup.
    HIGH similarity → LOW rank.  No duplicates possible.
    """
    guess = req.guess.lower().strip()
    sw    = req.secret_word.lower().strip()

    # Ensure rank map is cached
    from_cache = sw in _rank_cache
    if not from_cache:
        print(f"[rank] cache miss '{sw}' — building…")
        _rank_cache[sw] = _build_rank_map(sw)

    rank_map = _rank_cache[sw]

    # ── Exact win ─────────────────────────────────────────────────────────────
    if guess == sw:
        return RankResponse(rank=1, similarity=1.0, vocab_size=len(VOCAB),
                            guess=guess, from_cache=from_cache)

    # ── In-vocab: O(1) lookup ─────────────────────────────────────────────────
    if guess in rank_map:
        rank  = rank_map[guess]
        embs  = hybrid_embed([guess, sw])
        sim   = float(np.dot(embs[0], embs[1]))
        print(f"[rank] '{guess}' vs '{sw}' → rank={rank}  sim={sim:.4f}")
        return RankResponse(rank=rank, similarity=round(sim, 6),
                            vocab_size=len(VOCAB), guess=guess,
                            from_cache=from_cache)

    # ── OOV: positional rank by counting vocab words that beat the guess ───────
    embs       = hybrid_embed([guess, sw])
    sim        = float(np.dot(embs[0], embs[1]))
    secret_emb = embs[1:2]

    raw_sims, _ = _index.search(secret_emb, len(VOCAB))
    vocab_sims  = raw_sims[0].astype(np.float64)

    # strict > : ties push OOV down (conservative)
    oov_rank = int(np.sum(vocab_sims > float(sim))) + 1
    oov_rank = max(1, min(oov_rank, len(VOCAB)))

    print(f"[rank/OOV] '{guess}' → rank~{oov_rank}  sim={sim:.4f}")
    return RankResponse(rank=oov_rank, similarity=round(sim, 6),
                        vocab_size=len(VOCAB), guess=guess,
                        from_cache=from_cache)