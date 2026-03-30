import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!
);

export async function POST(req: NextRequest) {
  try {
    const { roomId, playerName } = await req.json();

    if (!roomId?.trim() || !playerName?.trim()) {
      return NextResponse.json({ error: "Room ID and name required" }, { status: 400 });
    }

    // Check room exists and is joinable
    const { data: room, error: roomError } = await supabase
      .from("rooms")
      .select("id, status")
      .eq("id", roomId.toUpperCase())
      .single();

    if (roomError || !room) {
      return NextResponse.json({ error: "Room not found" }, { status: 404 });
    }

    if (room.status === "finished") {
      return NextResponse.json({ error: "Game has already ended" }, { status: 400 });
    }

    // Check for duplicate name
    const { data: existing } = await supabase
      .from("players")
      .select("id")
      .eq("room_id", roomId.toUpperCase())
      .eq("name", playerName.trim())
      .single();

    if (existing) {
      return NextResponse.json({ error: "Name already taken in this room" }, { status: 400 });
    }

    // Create player
    const playerId = `${roomId}_${Date.now()}`;
    const { error: playerError } = await supabase.from("players").insert({
      id: playerId,
      room_id: roomId.toUpperCase(),
      name: playerName.trim(),
      guess_count: 0,
      completed: false,
    });

    if (playerError) throw playerError;

    return NextResponse.json({ roomId: roomId.toUpperCase(), playerId });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Failed to join room" }, { status: 500 });
  }
}
