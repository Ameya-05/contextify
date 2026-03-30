import { createClient } from "@supabase/supabase-js";
import GameRoom from "@/components/GameRoom";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!
);

export default async function RoomPage({ params }: { params: { id: string } }) {
  const { data: room } = await supabase
    .from("rooms")
    .select("id, status, host_name, created_at")
    .eq("id", params.id.toUpperCase())
    .single();

  if (!room) return notFound();

  return <GameRoom roomId={params.id.toUpperCase()} initialStatus={room.status} hostName={room.host_name} />;
}
