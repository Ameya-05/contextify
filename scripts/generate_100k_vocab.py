import os
import re
import json
import urllib.request
import faiss
import numpy as np
from sentence_transformers import SentenceTransformer

# ==========================================
# 1. DOWNLOAD & CLEAN VOCABULARY
# ==========================================
VOCAB_URL        = "https://raw.githubusercontent.com/dwyl/english-words/master/words_alpha.txt"
VOCAB_FILE       = "words_alpha.txt"
CLEAN_VOCAB_FILE = "vocab_100k.json"

# Regex: must be 3-15 lowercase alpha characters only
_VALID_WORD_RE = re.compile(r'^[a-z]{3,15}$')

# Pattern that flags likely garbage/non-English tokens:
# 4+ consecutive consonants that never appear in real English words
_GARBAGE_RE = re.compile(r'[bcdfghjklmnpqrstvwxyz]{5,}')


def is_valid_word(w: str) -> bool:
    """
    Strict word filter — removes:
      • non-alpha / mixed-case / too short / too long
      • consonant-cluster garbage tokens (e.g. pxgnbx, bcdfgh)
      • common suffix-only derivations that add no game value
    """
    if not _VALID_WORD_RE.match(w):
        return False
    if _GARBAGE_RE.search(w):          # e.g. "pxgnbx", "strngth" clusters
        return False
    if w.endswith(("ness", "tion", "ment", "ology", "itis", "ivity")):
        return False
    return True


def download_and_clean_vocab(target_size: int = 50000) -> list[str]:
    if not os.path.exists(VOCAB_FILE):
        print("Downloading raw vocabulary...")
        urllib.request.urlretrieve(VOCAB_URL, VOCAB_FILE)

    with open(VOCAB_FILE, "r", encoding="utf-8") as f:
        raw_words = [w.lower().strip() for w in f.read().splitlines()]

    # Load common-words list for priority sorting
    common_words_set: set[str] = set()
    common_file = os.path.join("lib", "mostCommon.json")
    if os.path.exists(common_file):
        with open(common_file, "r", encoding="utf-8") as f:
            common_words_set = {w.lower().strip() for w in json.load(f)}
    else:
        print(f"Warning: {common_file} not found — priority sorting disabled.")

    # Core anchor words — always included regardless of filter
    CORE_WORDS = [
        # general semantic anchors
        "animal", "plant", "food", "vehicle", "object", "tool",
        "emotion", "feeling", "color", "shape", "material",
        "job", "profession", "place", "building", "nature",
        "body", "family", "relationship", "action",
        # visual / shape domain (fixes shadow → outline / silhouette)
        "shadow", "silhouette", "outline", "shade", "figure",
        "shape", "contour", "profile", "form", "image",
        "dark", "light", "contrast", "reflection", "projection",
        # physical process / functional domain
        "steam", "pressure", "vent", "spring", "heat", "boil",
        "erupt", "eruption", "magma", "lava", "geothermal",
        "flame", "wax", "wick", "fire", "burn", "melt", "smoke",
        "liquid", "gas", "vapor", "flow", "burst", "force",
        # bellows / pump / airflow domain (NEW — functional fix)
        "bellows", "pump", "air", "blow", "forge", "draft",
        "compress", "inflate", "fan", "ventilate", "piston",
        "furnace", "blacksmith", "anvil", "smelt", "hearth",
        # candle / light tool domain
        "candle", "torch", "lantern", "wax", "wick", "flame",
        # market / place domain
        "bazaar", "market", "store", "shop", "stall", "trade",
        "vendor", "merchant", "goods", "plaza", "fair",
        # tool / mechanism domain
        "lever", "pulley", "gear", "wheel", "axle", "crank",
        "valve", "pipe", "nozzle", "chamber", "cylinder",
        # existing test words
        "crocodile", "reptile", "lizard", "cinnamon", "spice",
        "nutmeg", "twilight", "dusk", "rainbow", "mountain", "loom",
        "comet", "meteor", "star", "planet", "space", "galaxy",
        "geyser", "volcano", "water", "mineral", "sulfur",
    ]

    # Apply strict filter then merge core words
    filtered = [w for w in raw_words if is_valid_word(w)]
    final_vocab = list(set(filtered + CORE_WORDS))

    # Priority sort: common words first, then by length, then alpha
    final_vocab = sorted(
        final_vocab,
        key=lambda w: (w not in common_words_set, len(w), w)
    )

    if len(final_vocab) > target_size:
        final_vocab = final_vocab[:target_size]

    final_vocab.sort()   # final alphabetical sort for stable indexing

    with open(CLEAN_VOCAB_FILE, "w", encoding="utf-8") as f:
        json.dump(final_vocab, f)

    print(f"Vocabulary saved: {len(final_vocab)} words  "
          f"(filtered {len(raw_words) - len(filtered)} garbage words)")
    return final_vocab


# ==========================================
# 2. EMBEDDING STRATEGY  (4-leg weighted hybrid)
# ==========================================
#
# WHY 4 LEGS?
# BGE-large is instruction-tuned: the prompt IS the semantic signal.
# Previous legs B and C both described "what a thing IS" (ontology).
# Neither asked "what a thing DOES" so bellows/pump/air shared no
# functional signal, and geyser/pressure/steam scored too far apart.
#
# Fix: dedicate one leg entirely to functional/causal language and
# give it DOUBLE WEIGHT so function-sharing words pull together
# without drowning out identity and perceptual anchors.
#
#  Leg A  wt=1  raw word
#          syntax/spelling anchor
#
#  Leg B  wt=2  "{w} is used to perform actions, causes effects,
#                works by a mechanism, and is functionally related
#                to its purpose and domain"
#          FUNCTIONAL anchor  ← key new leg
#          bellows↔pump↔air, geyser↔steam↔pressure, candle↔flame↔melt
#
#  Leg C  wt=1  "{w} is a type of object, creature, place,
#                substance, or concept in the real world"
#          ONTOLOGICAL anchor
#          crocodile↔reptile, cinnamon↔spice
#
#  Leg D  wt=1  "{w} in visual, physical, and sensory context"
#          PERCEPTUAL anchor
#          shadow↔silhouette↔outline
#
# final = L2_norm( (A + 2B + C + D) / 5 )
#
# ALL FOUR FORMAT FUNCTIONS must be character-for-character identical in:
#   generate_100k_vocab.py  <->  faiss_service.py  <->  similarity.ts

MODEL_NAME = "BAAI/bge-large-en-v1.5"
INDEX_FILE = "vocab_index.faiss"


def fmt_raw(word: str) -> str:
    """Leg A — bare word."""
    return word.lower().strip()

def fmt_functional(word: str) -> str:
    """Leg B — functional/causal anchor (double-weighted)."""
    w = word.lower().strip()
    return (f"{w} is used to perform actions, causes effects, "
            f"works by a mechanism, and is functionally related to its purpose and domain")

def fmt_ontological(word: str) -> str:
    """Leg C — ontological/category anchor."""
    w = word.lower().strip()
    return f"{w} is a type of object, creature, place, substance, or concept in the real world"

def fmt_perceptual(word: str) -> str:
    """Leg D — visual/perceptual anchor."""
    w = word.lower().strip()
    return f"{w} in visual, physical, and sensory context"


def hybrid_embed(model: SentenceTransformer,
                 words: list[str],
                 batch_size: int = 256) -> np.ndarray:
    """
    4-leg weighted hybrid. Weights: A=1, B=2, C=1, D=1 -> sum/5.
    Returns float32 (len(words), dim), each row L2-normalised.
    dot-product of two rows == cosine similarity.
    """
    def enc(texts: list[str]) -> np.ndarray:
        return model.encode(
            texts, batch_size=batch_size,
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


def hybrid_embed_single(model: SentenceTransformer, word: str) -> np.ndarray:
    """Returns shape (1, dim)."""
    return hybrid_embed(model, [word], batch_size=1)


# ==========================================
# 3. BUILD FAISS INDEX
# ==========================================

def build_faiss_index(vocab: list[str]):
    """Delete stale index, regenerate 3-leg hybrid embeddings, rebuild FAISS."""
    if os.path.exists(INDEX_FILE):
        print(f"Removing stale index: {INDEX_FILE}")
        os.remove(INDEX_FILE)

    print(f"Loading model: {MODEL_NAME}…")
    model = SentenceTransformer(MODEL_NAME)

    print(f"Encoding {len(vocab)} vocab words — leg A (raw)…")
    emb_a = model.encode(
        [fmt_raw(w) for w in vocab], batch_size=256,
        normalize_embeddings=True, show_progress_bar=True,
    ).astype(np.float64)

    print("Encoding — leg B (functional, wt=2)…")
    emb_b = model.encode(
        [fmt_functional(w) for w in vocab], batch_size=256,
        normalize_embeddings=True, show_progress_bar=True,
    ).astype(np.float64)

    print("Encoding — leg C (ontological)…")
    emb_c = model.encode(
        [fmt_ontological(w) for w in vocab], batch_size=256,
        normalize_embeddings=True, show_progress_bar=True,
    ).astype(np.float64)

    print("Encoding — leg D (perceptual)…")
    emb_d = model.encode(
        [fmt_perceptual(w) for w in vocab], batch_size=256,
        normalize_embeddings=True, show_progress_bar=True,
    ).astype(np.float64)

    combined = (emb_a + 2.0 * emb_b + emb_c + emb_d) / 5.0
    norms    = np.linalg.norm(combined, axis=1, keepdims=True)
    norms    = np.where(norms == 0, 1.0, norms)
    embeddings = (combined / norms).astype("float32")

    dim = embeddings.shape[1]
    print(f"dim={dim}  vocab_size={len(vocab)}")

    index = faiss.IndexFlatIP(dim)
    index.add(embeddings)
    faiss.write_index(index, INDEX_FILE)
    print(f"FAISS index saved → {INDEX_FILE}")
    return index, model


# ==========================================
# 4. RANK MAP  (strict, no duplicates)
# ==========================================

def build_rank_map(target_word: str,
                   index,
                   vocab: list[str],
                   model) -> dict[str, dict]:
    """
    Builds a strictly-unique 1-based rank map for every vocab word
    relative to target_word.

    Duplicate-rank fix
    ------------------
    FAISS returns float32. Words in tight semantic clusters can have
    identical scores → multiple words at rank 1.

    Fix: add per-position epsilon noise (fixed seed = reproducible)
    before the final argsort.  Epsilon (~1e-6) is 1000× smaller than
    typical real similarity differences (~1e-3), so semantic order
    is fully preserved while ties are broken.

    Guarantees: every rank in [1, len(vocab)] is unique.
    """
    print(f"\n{'='*55}")
    print(f"  Rank map: {target_word.upper()}")
    print(f"{'='*55}")

    target_emb = hybrid_embed_single(model, target_word)  # (1, dim)

    if index.ntotal != len(vocab):
        raise ValueError(f"Index size {index.ntotal} != vocab size {len(vocab)}")

    k = len(vocab)
    raw_sims, raw_idxs = index.search(target_emb, k)
    # raw_sims[0]: float32 cosine similarities, sorted desc by FAISS
    # raw_idxs[0]: corresponding vocab positions

    # Promote to float64 before adding epsilon to avoid float32 overflow
    sims = raw_sims[0].astype(np.float64)
    idxs = raw_idxs[0]

    # Epsilon tie-breaking — fixed seed for determinism across restarts
    rng     = np.random.default_rng(seed=42)
    epsilon = rng.uniform(0, 1e-6, size=k)
    sims   += epsilon   # every score is now unique

    # Re-sort descending (FAISS order mostly correct; epsilon may swap ties)
    order       = np.argsort(-sims)
    sorted_idxs = idxs[order]
    sorted_sims = sims[order]

    # Assign strictly increasing 1-based ranks
    ranks_dict: dict[str, dict] = {}
    for rank, vocab_pos in enumerate(sorted_idxs, start=1):
        word = vocab[int(vocab_pos)]
        ranks_dict[word] = {
            "rank":       rank,
            "similarity": round(float(sorted_sims[rank - 1]), 6),
        }

    # ── Assertions ────────────────────────────────────────────────────────────
    all_ranks = [v["rank"] for v in ranks_dict.values()]
    assert len(set(all_ranks)) == len(all_ranks), "BUG: duplicate ranks!"
    assert len(all_ranks) == k,                   "BUG: incomplete rank map!"

    target_rank = ranks_dict.get(target_word, {}).get("rank", "OOV")
    print(f"Target '{target_word}' → rank {target_rank}  (expected 1 if in vocab)")

    print("Top 20:")
    for i in range(min(20, k)):
        w = vocab[int(sorted_idxs[i])]
        s = float(sorted_sims[i])
        print(f"  {i+1:>3}. {w:<22}  sim={s:.6f}")

    return ranks_dict


# ==========================================
# 5. VALIDATION SUITE
# ==========================================

# (target, probe, max_acceptable_rank, description)
VALIDATION_CASES = [
    # Bellows — functional relationships (the key new test)
    ("bellows",   "pump",          5,  "bellows → pump       (function: move air)"),
    ("bellows",   "air",          10,  "bellows → air        (medium)"),
    ("bellows",   "fire",         20,  "bellows → fire       (purpose: stoke)"),
    ("bellows",   "forge",        20,  "bellows → forge      (context)"),
    ("bellows",   "blow",         15,  "bellows → blow       (action)"),
    # Geyser — physical process
    ("geyser",    "steam",        10,  "geyser → steam       (output process)"),
    ("geyser",    "pressure",     30,  "geyser → pressure    (mechanism)"),
    ("geyser",    "spring",       20,  "geyser → spring      (source)"),
    ("geyser",    "vent",         50,  "geyser → vent        (structure)"),
    # Shadow — visual/perceptual
    ("shadow",    "silhouette",    5,  "shadow → silhouette  (visual)"),
    ("shadow",    "shade",         5,  "shadow → shade       (visual)"),
    ("shadow",    "outline",      50,  "shadow → outline     (shape)"),
    # Candle — material + functional
    ("candle",    "wax",           5,  "candle → wax         (material)"),
    ("candle",    "wick",         10,  "candle → wick        (component)"),
    ("candle",    "flame",         5,  "candle → flame       (process)"),
    # Bazaar — place/category
    ("bazaar",    "market",       10,  "bazaar → market      (synonym)"),
    ("bazaar",    "shop",         20,  "bazaar → shop        (place)"),
    # Cinnamon — category
    ("cinnamon",  "spice",         5,  "cinnamon → spice     (category)"),
    ("cinnamon",  "nutmeg",       10,  "cinnamon → nutmeg    (sibling)"),
    # Crocodile — taxonomy
    ("crocodile", "reptile",      10,  "crocodile → reptile  (taxonomy)"),
    ("crocodile", "alligator",    10,  "crocodile → alligator (sibling)"),
]


def run_validation(index, vocab: list[str], model) -> bool:
    print("\n" + "="*65)
    print("  VALIDATION SUITE")
    print("="*65)

    # Group probes by target to avoid duplicate rank-map builds
    targets: dict[str, list] = {}
    for word_a, word_b, ceiling, label in VALIDATION_CASES:
        targets.setdefault(word_a, []).append((word_b, ceiling, label))

    all_pass = True
    results  = []

    for target, probes in targets.items():
        rank_map = build_rank_map(target, index, vocab, model)
        for word_b, ceiling, label in probes:
            entry = rank_map.get(word_b)
            if entry is None:
                results.append((label, "MISSING", ceiling, False))
                all_pass = False
            else:
                actual = entry["rank"]
                passed = actual <= ceiling
                if not passed:
                    all_pass = False
                results.append((label, actual, ceiling, passed))

    print(f"\n{'Label':<42} {'Actual':>7}  {'Ceiling':>8}  Status")
    print("-"*68)
    for label, actual, ceiling, passed in results:
        status = "✅ PASS" if passed else "❌ FAIL"
        print(f"  {label:<40} {str(actual):>7}  {'<='+str(ceiling):>8}  {status}")

    print()
    if all_pass:
        print("✅  ALL CHECKS PASSED")
    else:
        print("⚠️  SOME CHECKS FAILED — review embedding strategy")
    return all_pass


# ==========================================
# MAIN
# ==========================================

if __name__ == "__main__":
    # 1. Clean vocabulary
    vocab = download_and_clean_vocab()

    # 2. Build FAISS index with 3-leg hybrid embeddings
    index, model = build_faiss_index(vocab)

    # 3. Run full validation suite
    run_validation(index, vocab, model)

    # 4. Persist rank maps for game test words
    TEST_WORDS = [
        "shadow", "candle", "geyser", "bazaar",
        "cinnamon", "crocodile", "comet", "mountain", "rainbow",
    ]
    for word in TEST_WORDS:
        rd = build_rank_map(word, index, vocab, model)
        out = f"precomputed_{word}.json"
        with open(out, "w", encoding="utf-8") as f:
            json.dump(rd, f)
        print(f"Saved → {out}")