"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { supabase, type Player, type Guess } from "@/lib/supabase";
import { getRankLabel, getRankColor } from "@/lib/similarityHelpers";
import clsx from "clsx";

type GuessEntry = {
  word: string;
  rank: number;
  isNew?: boolean;
};

export default function GameRoom({
  roomId,
  initialStatus,
  hostName,
}: {
  roomId: string;
  initialStatus: string;
  hostName: string;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [players, setPlayers] = useState<Player[]>([]);
  const [myGuesses, setMyGuesses] = useState<GuessEntry[]>([]);
  const [recentGuesses, setRecentGuesses] = useState<Guess[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [won, setWon] = useState(false);
  const [guessCount, setGuessCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [playerInfo, setPlayerInfo] = useState<{ playerId: string; playerName: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Load player from sessionStorage
  useEffect(() => {
    const stored = sessionStorage.getItem(`player_${roomId}`);
    if (stored) {
      setPlayerInfo(JSON.parse(stored));
    }
  }, [roomId]);

  const isHost = playerInfo?.playerName === hostName;

  // Load initial data
  const loadPlayers = useCallback(async () => {
    const { data } = await supabase
      .from("players")
      .select("*")
      .eq("room_id", roomId)
      .order("guess_count", { ascending: true });
    if (data) setPlayers(data);
  }, [roomId]);

  const loadMyGuesses = useCallback(async () => {
    if (!playerInfo) return;
    const { data } = await supabase
      .from("guesses")
      .select("*")
      .eq("room_id", roomId)
      .eq("player_id", playerInfo.playerId)
      .order("created_at", { ascending: false });
    if (data) {
      setMyGuesses(data.map((g) => ({ word: g.word, rank: g.rank })));
    }
  }, [roomId, playerInfo]);

  const loadRecentGuesses = useCallback(async () => {
    const { data } = await supabase
      .from("guesses")
      .select("*")
      .eq("room_id", roomId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (data) setRecentGuesses(data);
  }, [roomId]);

  useEffect(() => {
    if (!playerInfo) return;
    loadPlayers();
    loadMyGuesses();
    loadRecentGuesses();
  }, [playerInfo, loadPlayers, loadMyGuesses, loadRecentGuesses]);

  // Realtime subscriptions
  useEffect(() => {
    // Room status changes
    const roomSub = supabase
      .channel(`room:${roomId}`)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "rooms",
        filter: `id=eq.${roomId}`,
      }, (payload) => {
        setStatus(payload.new.status);
      })
      .subscribe();

    // Player changes
    const playerSub = supabase
      .channel(`players:${roomId}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "players",
        filter: `room_id=eq.${roomId}`,
      }, () => {
        loadPlayers();
      })
      .subscribe();

    // New guesses (for activity feed)
    const guessSub = supabase
      .channel(`guesses:${roomId}`)
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "guesses",
        filter: `room_id=eq.${roomId}`,
      }, (payload) => {
        const g = payload.new as Guess;
        setRecentGuesses((prev) => [g, ...prev].slice(0, 20));
        loadPlayers();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(roomSub);
      supabase.removeChannel(playerSub);
      supabase.removeChannel(guessSub);
    };
  }, [roomId, loadPlayers]);

  async function handleGuess() {
    if (!input.trim() || loading || won || !playerInfo) return;
    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/guess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId,
          playerId: playerInfo.playerId,
          playerName: playerInfo.playerName,
          word: input.trim(),
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        if (data.error === "You already found the word!") setWon(true);
        setError(data.error);
        return;
      }

      if (data.duplicate) {
        setError("Already guessed that word!");
        return;
      }

      const newEntry: GuessEntry = { word: input.trim().toLowerCase(), rank: data.rank, isNew: true };
      setMyGuesses((prev) => {
        const filtered = prev.filter((g) => g.word !== newEntry.word);
        return [newEntry, ...filtered];
      });
      setGuessCount(data.guessCount);

      if (data.isUnknown) {
        setError("⚠️ Word not in NLP vocabulary — try a more common English word");
      }

      if (data.isWin) {
        setWon(true);
      }

      setInput("");
      setTimeout(() => inputRef.current?.focus(), 50);
    } catch {
      setError("Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  const [starting, setStarting] = useState(false);

  async function handleStart() {
    if (starting) return;
    setStarting(true);
    try {
      const res = await fetch("/api/start-game", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId, hostName }),
      });
      if (res.ok) {
        setStatus("playing");
      }
    } finally {
      setStarting(false);
    }
  }

  function copyRoomCode() {
    navigator.clipboard.writeText(roomId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // Sort my guesses by rank
  const sortedGuesses = [...myGuesses].sort((a, b) => {
    if (a.rank === 0) return -1;
    if (b.rank === 0) return 1;
    if (a.rank === 9999 && b.rank === 9999) return 0;
    if (a.rank === 9999) return 1;
    if (b.rank === 9999) return -1;
    return a.rank - b.rank;
  });

  const completedPlayers = players.filter((p) => p.completed).sort((a, b) => {
    if (a.finished_at && b.finished_at) return new Date(a.finished_at).getTime() - new Date(b.finished_at).getTime();
    return a.guess_count - b.guess_count;
  });

  return (
    <main className="min-h-screen grid-bg">
      {/* Header */}
      <header className="border-b border-zinc-800 bg-zinc-950/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-xl">🧠</span>
            <span className="font-black text-xl tracking-tight" style={{ fontFamily: 'Syne, sans-serif' }}>
              CON<span className="text-indigo-400">TEXT</span>IFY
            </span>
            <span className="text-zinc-600">·</span>
            <button
              onClick={copyRoomCode}
              className="font-mono text-sm bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded-lg px-3 py-1 flex items-center gap-2 transition-colors"
            >
              {copied ? "✓ Copied!" : roomId}
              <svg className="w-3.5 h-3.5 text-zinc-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
            </button>
          </div>

          <div className="flex items-center gap-3">
            <div className={clsx(
              "px-3 py-1 rounded-full text-xs font-mono font-semibold uppercase tracking-wider",
              status === "waiting" ? "bg-amber-900/40 text-amber-400 border border-amber-800" :
              status === "playing" ? "bg-emerald-900/40 text-emerald-400 border border-emerald-800" :
              "bg-zinc-800 text-zinc-400 border border-zinc-700"
            )}>
              {status}
            </div>
            {playerInfo && (
              <div className="text-sm text-zinc-400 font-mono">
                <span className="text-zinc-600">you: </span>
                <span className="text-zinc-200">{playerInfo.playerName}</span>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left panel: Game */}
        <div className="lg:col-span-2 space-y-4">
          {/* Waiting state */}
          {status === "waiting" && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-8 text-center">
              <div className="text-5xl mb-4">⏳</div>
              <h2 className="text-2xl font-bold mb-2">Waiting for players...</h2>
              <p className="text-zinc-400 mb-1">Share the room code with friends</p>
              <button
                onClick={copyRoomCode}
                className="font-mono text-3xl font-black tracking-widest text-indigo-400 hover:text-indigo-300 transition-colors my-4 block mx-auto"
              >
                {roomId}
              </button>
              <p className="text-zinc-600 text-sm mb-6">{copied ? "✓ Copied to clipboard!" : "Click to copy"}</p>

              {isHost && (
                <button
                  onClick={handleStart}
                  disabled={players.length < 1 || starting}
                  className="px-8 py-3 bg-indigo-500 hover:bg-indigo-400 disabled:bg-zinc-700 disabled:text-zinc-500 text-white font-bold rounded-xl transition-all hover:scale-105 active:scale-95"
                >
                  {starting ? "Starting..." : "Start Game →"}
                </button>
              )}
              {!isHost && (
                <p className="text-zinc-500 text-sm">Waiting for {hostName} to start the game...</p>
              )}
            </div>
          )}

          {/* Win banner */}
          {won && (
            <div className="rounded-2xl border border-yellow-500/50 bg-yellow-900/20 p-5 win-glow animate-pop">
              <div className="flex items-center gap-3">
                <span className="text-3xl">🎉</span>
                <div>
                  <p className="font-black text-yellow-300 text-xl">You found it!</p>
                  <p className="text-yellow-500 text-sm font-mono">
                    {guessCount} guess{guessCount !== 1 ? "es" : ""} · Keep watching others play!
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Input */}
          {status === "playing" && !won && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
              <div className="flex gap-3">
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => { setInput(e.target.value); setError(""); }}
                  onKeyDown={(e) => e.key === "Enter" && handleGuess()}
                  placeholder="Type a word and press Enter..."
                  disabled={loading}
                  className="flex-1 bg-zinc-800 border border-zinc-700 focus:border-indigo-500 rounded-xl px-4 py-3 text-white placeholder-zinc-600 outline-none transition-colors font-mono text-lg"
                  autoFocus
                />
                <button
                  onClick={handleGuess}
                  disabled={loading || !input.trim()}
                  className="px-5 py-3 bg-indigo-500 hover:bg-indigo-400 disabled:bg-zinc-700 disabled:text-zinc-500 text-white font-bold rounded-xl transition-all hover:scale-105 active:scale-95 whitespace-nowrap"
                >
                  {loading ? (
                    <svg className="animate-spin w-5 h-5" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                    </svg>
                  ) : "→"}
                </button>
              </div>
              {error && (
                <p className="mt-2 text-red-400 text-sm font-mono">{error}</p>
              )}
              <p className="mt-2 text-zinc-600 text-xs font-mono">
                {guessCount} guess{guessCount !== 1 ? "es" : ""} · Lower rank = closer to the answer
              </p>
            </div>
          )}

          {/* My Guesses */}
          {status === "playing" && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
                <span className="text-sm font-semibold text-zinc-400">Your Guesses</span>
                <span className="text-xs font-mono text-zinc-600">{sortedGuesses.length} words</span>
              </div>
              <div className="max-h-96 overflow-y-auto">
                {sortedGuesses.length === 0 ? (
                  <div className="px-4 py-8 text-center text-zinc-600 font-mono text-sm">
                    No guesses yet. Start guessing!
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-800/50">
                    {sortedGuesses.map((g, i) => (
                      <div
                        key={g.word}
                        className={clsx(
                          "flex items-center gap-3 px-4 py-2.5 rank-bar",
                          g.isNew && i === 0 && "animate-pop"
                        )}
                      >
                        <span className="text-zinc-600 font-mono text-xs w-5 text-right">{i + 1}</span>
                        <span className={clsx(
                          "flex-1 font-mono text-sm font-semibold px-3 py-1.5 rounded-lg border",
                          getRankColor(g.rank)
                        )}>
                          {g.word}
                        </span>
                        <div className="text-right min-w-[80px]">
                          {g.rank === 0 ? (
                            <span className="text-yellow-300 font-bold text-sm">🎯 WIN</span>
                          ) : g.rank === 9999 ? (
                            <span className="text-zinc-600 font-mono text-xs">far</span>
                          ) : (
                            <span className="text-zinc-300 font-mono text-sm font-bold">#{g.rank}</span>
                          )}
                        </div>
                        <div className="text-xs text-zinc-500 w-24 text-right hidden sm:block">
                          {getRankLabel(g.rank)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right panel: Players & Activity */}
        <div className="space-y-4">
          {/* Players */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800">
              <span className="text-sm font-semibold text-zinc-400">Players ({players.length})</span>
            </div>
            <div className="divide-y divide-zinc-800/50">
              {players.length === 0 ? (
                <div className="px-4 py-4 text-zinc-600 text-sm font-mono">No players yet</div>
              ) : (
                players
                  .sort((a, b) => {
                    if (a.completed && !b.completed) return -1;
                    if (!a.completed && b.completed) return 1;
                    return a.guess_count - b.guess_count;
                  })
                  .map((p, i) => (
                    <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                      <div className={clsx(
                        "w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold",
                        p.completed ? "bg-yellow-900/50 text-yellow-400 border border-yellow-700" :
                        p.name === playerInfo?.playerName ? "bg-indigo-900/50 text-indigo-400 border border-indigo-700" :
                        "bg-zinc-800 text-zinc-500 border border-zinc-700"
                      )}>
                        {p.completed ? "🏆" : i + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={clsx(
                            "font-semibold text-sm truncate",
                            p.name === playerInfo?.playerName ? "text-indigo-300" : "text-zinc-200"
                          )}>
                            {p.name}
                          </span>
                          {p.name === hostName && (
                            <span className="text-xs text-zinc-600 font-mono">host</span>
                          )}
                        </div>
                        <div className="text-xs text-zinc-600 font-mono">
                          {p.completed ? `✓ ${p.guess_count} guesses` : `${p.guess_count} guesses`}
                        </div>
                      </div>
                      {p.completed && (
                        <span className="text-yellow-400 text-lg">🏆</span>
                      )}
                    </div>
                  ))
              )}
            </div>
          </div>

          {/* Leaderboard when someone completed */}
          {completedPlayers.length > 0 && (
            <div className="rounded-2xl border border-yellow-800/40 bg-yellow-900/10 overflow-hidden">
              <div className="px-4 py-3 border-b border-yellow-800/30">
                <span className="text-sm font-semibold text-yellow-500">🏆 Finished</span>
              </div>
              <div className="divide-y divide-yellow-800/20">
                {completedPlayers.map((p, i) => (
                  <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="text-yellow-500 font-mono text-sm">#{i + 1}</span>
                    <span className="flex-1 text-yellow-200 font-semibold text-sm">{p.name}</span>
                    <span className="text-yellow-600 font-mono text-xs">{p.guess_count} guesses</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Activity Feed */}
          {status === "playing" && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-800">
                <span className="text-sm font-semibold text-zinc-400">Live Activity</span>
              </div>
              <div className="max-h-60 overflow-y-auto">
                {recentGuesses.length === 0 ? (
                  <div className="px-4 py-4 text-zinc-600 text-sm font-mono">Waiting for guesses...</div>
                ) : (
                  <div className="divide-y divide-zinc-800/30">
                    {recentGuesses.map((g) => (
                      <div key={g.id} className="flex items-center gap-2 px-4 py-2">
                        <span className="text-zinc-500 text-xs font-mono truncate max-w-[70px]">{g.player_name}</span>
                        <span className="text-zinc-600">·</span>
                        <span className={clsx(
                          "font-mono text-xs font-semibold px-2 py-0.5 rounded border",
                          getRankColor(g.rank)
                        )}>
                          {g.word}
                        </span>
                        <span className="ml-auto text-xs font-mono text-zinc-500">
                          {g.rank === 0 ? "🎯" : g.rank === 9999 ? "far" : `#${g.rank}`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Hint / Temperature guide */}
          {status === "playing" && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
              <p className="text-xs font-mono text-zinc-600 uppercase tracking-widest mb-3">Rank Guide</p>
              <div className="space-y-1.5">
                {[
                  { range: "#1–5", label: "🔥 Scorching", color: "text-red-400" },
                  { range: "#6–50", label: "♨️ Hot", color: "text-orange-400" },
                  { range: "#51–150", label: "☀️ Warm", color: "text-amber-400" },
                  { range: "#151–500", label: "🌤️ Lukewarm", color: "text-lime-400" },
                  { range: "#500+", label: "❄️ Cold", color: "text-blue-400" },
                ].map((r) => (
                  <div key={r.range} className="flex items-center justify-between text-xs font-mono">
                    <span className="text-zinc-600">{r.range}</span>
                    <span className={r.color}>{r.label}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
