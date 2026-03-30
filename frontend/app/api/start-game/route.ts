import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!
);

export async function POST(req: NextRequest) {
  try {
    const { roomId, hostName } = await req.json();

    const { data: room } = await supabase
      .from("rooms")
      .select("host_name, status")
      .eq("id", roomId)
      .single();

    if (!room) return NextResponse.json({ error: "Room not found" }, { status: 404 });
    if (room.host_name !== hostName) return NextResponse.json({ error: "Only host can start" }, { status: 403 });
    if (room.status !== "waiting") return NextResponse.json({ error: "Game already started" }, { status: 400 });

    const { error } = await supabase
      .from("rooms")
      .update({ status: "playing" })
      .eq("id", roomId);

    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Failed to start game" }, { status: 500 });
  }
}
