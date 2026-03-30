import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getRandomWord } from "@/lib/words";
import { buildWordRanks } from "@/lib/similarity";
import { customAlphabet } from "nanoid";

const nanoid = customAlphabet("ABCDEFGHJKMNPQRSTUVWXYZ23456789", 6);

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!
);

export async function POST(req: NextRequest) {
  try {
    const { hostName } = await req.json();

    if (!hostName?.trim()) {
      return NextResponse.json({ error: "Host name required" }, { status: 400 });
    }

    const roomId = nanoid();
    const secretWord = getRandomWord();

    console.log(`[create-room] roomId=${roomId} secretWord=${secretWord}`);

    // Trigger precomputation of the full rank map on the NLP service.
    // This caches {word: rank} for all ~100k vocabulary words so that
    // subsequent /api/guess calls are instant O(1) lookups.
    const rankInfo = await buildWordRanks(secretWord);
    console.log(
      `[create-room] rank_map_size=${rankInfo.rank_map_size} cached=${rankInfo.cached}`
    );

    // Validate the rank map was actually built
    if (rankInfo.rank_map_size === 0) {
      throw new Error(
        "NLP service returned empty rank map. Check NLP service logs."
      );
    }

    // Create room — word_ranks column is no longer used for storing the map
    // (the NLP service caches it in memory keyed by secret_word).
    // We store the rank_map_size for observability/debugging.
    const { error: roomError } = await supabase.from("rooms").insert({
      id: roomId,
      secret_word: secretWord,
      word_ranks: { rank_map_size: rankInfo.rank_map_size }, // metadata only
      status: "waiting",
      host_name: hostName.trim(),
    });

    if (roomError) throw roomError;

    // Create host player
    const playerId = `${roomId}_${Date.now()}`;
    const { error: playerError } = await supabase.from("players").insert({
      id: playerId,
      room_id: roomId,
      name: hostName.trim(),
      guess_count: 0,
      completed: false,
    });

    if (playerError) throw playerError;

    return NextResponse.json({ roomId, playerId });
  } catch (error) {
    console.error("[create-room] Error:", error);
    return NextResponse.json({ error: "Failed to create room" }, { status: 500 });
  }
}
