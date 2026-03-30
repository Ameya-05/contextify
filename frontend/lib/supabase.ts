import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export type Room = {
  id: string;
  secret_word: string;
  word_ranks: Record<string, number>;
  status: "waiting" | "playing" | "finished";
  host_name: string;
  created_at: string;
};

export type Player = {
  id: string;
  room_id: string;
  name: string;
  guess_count: number;
  completed: boolean;
  finished_at: string | null;
  created_at: string;
};

export type Guess = {
  id: string;
  room_id: string;
  player_id: string;
  player_name: string;
  word: string;
  rank: number;
  created_at: string;
};
