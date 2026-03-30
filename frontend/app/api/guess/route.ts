import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getWordRank } from "@/lib/similarity";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!
);

export async function POST(req: NextRequest) {
  try {
    const { roomId, playerId, playerName, word } = await req.json();

    if (!word?.trim()) {
      return NextResponse.json({ error: "Word required" }, { status: 400 });
    }

    const normalized = word.toLowerCase().trim();

    if (!/^[a-zA-Z]+$/.test(normalized)) {
      return NextResponse.json({ error: "Only letters allowed" }, { status: 400 });
    }

    // ── Fetch room ──────────────────────────────────────────────────────────
    const { data: room, error: roomError } = await supabase
      .from("rooms")
      .select("secret_word, status")
      .eq("id", roomId)
      .single();

    if (roomError || !room) {
      return NextResponse.json({ error: "Room not found" }, { status: 404 });
    }
    if (room.status !== "playing") {
      return NextResponse.json({ error: "Game not in progress" }, { status: 400 });
    }

    // ── Fetch player ────────────────────────────────────────────────────────
    const { data: player } = await supabase
      .from("players")
      .select("completed, guess_count")
      .eq("id", playerId)
      .single();

    if (player?.completed) {
      return NextResponse.json({ error: "You already found the word!" }, { status: 400 });
    }

    // ── Duplicate guess check ───────────────────────────────────────────────
    const { data: dupGuess } = await supabase
      .from("guesses")
      .select("rank")
      .eq("room_id", roomId)
      .eq("player_id", playerId)
      .eq("word", normalized)
      .single();

    if (dupGuess) {
      return NextResponse.json({ word: normalized, rank: dupGuess.rank, duplicate: true });
    }

    // ── Rank computation ────────────────────────────────────────────────────
    const secretWord = room.secret_word.toLowerCase();
    const isWin      = normalized === secretWord;

    let rank: number;
    let similarity: number;

    if (isWin) {
      // Exact match: rank 0 signals the win in UI helpers
      // (getRankLabel(0) → "🎉 YOU GOT IT!")
      rank       = 0;
      similarity = 1.0;
      console.log(`[guess] WIN: "${normalized}"`);
    } else {
      /**
       * getWordRank() returns an ACCURATE rank from the FAISS backend.
       *
       * Guarantee:  HIGH similarity → LOW rank
       *             e.g. "meteor" guessed when secret="comet" → rank ~5
       *                  "car"    guessed when secret="comet" → rank ~45000
       *
       * Path 1 (FAISS_SERVICE_URL set):
       *   Calls Python faiss_service.py /rank endpoint.
       *   The backend embeds the guess with hybrid_embed() (same strategy as
       *   the index), then counts how many vocab words sit above it in the
       *   similarity ordering for secret_word.
       *
       * Path 2 (fallback):
       *   HuggingFace hybrid embed + deterministic similarity→rank curve.
       */
      const result = await getWordRank(normalized, secretWord);
      rank         = result.rank;
      similarity   = result.similarity;

      console.log(
        `[guess] word="${normalized}" secret="${secretWord}" ` +
        `rank=${rank} similarity=${similarity.toFixed(4)} ` +
        `vocab_size=${result.vocab_size}`
      );
    }

    // ── Persist ─────────────────────────────────────────────────────────────
    await supabase.from("guesses").insert({
      room_id:     roomId,
      player_id:   playerId,
      player_name: playerName,
      word:        normalized,
      rank,
    });

    const newGuessCount = (player?.guess_count ?? 0) + 1;

    await supabase
      .from("players")
      .update({
        guess_count: newGuessCount,
        completed:   isWin,
        finished_at: isWin ? new Date().toISOString() : null,
      })
      .eq("id", playerId);

    return NextResponse.json({
      word:       normalized,
      rank,
      similarity: Number(similarity.toFixed(4)),
      isWin,
      guessCount: newGuessCount,
      isUnknown:  false,
    });
  } catch (error) {
    console.error("[guess] Error:", error);
    return NextResponse.json({ error: "Failed to process guess" }, { status: 500 });
  }
}