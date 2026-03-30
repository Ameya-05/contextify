"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function HomePage() {
  const router = useRouter();
  const [mode, setMode] = useState<"home" | "create" | "join">("home");
  const [name, setName] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleCreate() {
    if (!name.trim()) return setError("Enter your name");
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/create-room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostName: name.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      sessionStorage.setItem(`player_${data.roomId}`, JSON.stringify({ playerId: data.playerId, playerName: name.trim() }));
      router.push(`/room/${data.roomId}`);
    } catch (e: any) {
      setError(e.message || "Failed to create room");
    } finally {
      setLoading(false);
    }
  }

  async function handleJoin() {
    if (!name.trim()) return setError("Enter your name");
    if (!roomCode.trim()) return setError("Enter room code");
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/join-room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: roomCode.toUpperCase().trim(), playerName: name.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      sessionStorage.setItem(`player_${data.roomId}`, JSON.stringify({ playerId: data.playerId, playerName: name.trim() }));
      router.push(`/room/${data.roomId}`);
    } catch (e: any) {
      setError(e.message || "Failed to join room");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen grid-bg flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="text-center mb-10">
          <div className="inline-flex items-center gap-3 mb-4">
            <span className="text-3xl">🧠</span>
            <h1 className="text-4xl font-black tracking-tight" style={{ fontFamily: 'Syne, sans-serif' }}>
              CON<span className="text-indigo-400">TEXT</span>IFY
            </h1>
          </div>
          <p className="text-zinc-400 text-sm font-mono">
            Guess the secret word · Beat your friends · Feel genius
          </p>
        </div>

        {/* Card */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 backdrop-blur p-6 shadow-2xl">
          {mode === "home" && (
            <div className="space-y-3">
              <button
                onClick={() => setMode("create")}
                className="w-full py-4 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-bold text-lg transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-indigo-500/20"
              >
                ✦ Create Room
              </button>
              <button
                onClick={() => setMode("join")}
                className="w-full py-4 rounded-xl border border-zinc-700 hover:border-zinc-500 bg-zinc-800/50 hover:bg-zinc-800 text-zinc-200 font-bold text-lg transition-all hover:scale-[1.02] active:scale-[0.98]"
              >
                → Join Room
              </button>

              {/* How to play */}
              <div className="mt-6 pt-5 border-t border-zinc-800">
                <p className="text-zinc-500 text-xs font-mono uppercase tracking-widest mb-3">How it works</p>
                <div className="space-y-2 text-sm text-zinc-400">
                  <div className="flex gap-3"><span className="text-indigo-400 font-mono">01</span><span>Guess any word — get a similarity rank</span></div>
                  <div className="flex gap-3"><span className="text-indigo-400 font-mono">02</span><span>Rank 1 = very close · High rank = far away</span></div>
                  <div className="flex gap-3"><span className="text-indigo-400 font-mono">03</span><span>Race to find the exact secret word</span></div>
                  <div className="flex gap-3"><span className="text-indigo-400 font-mono">04</span><span>Fewest guesses wins 🏆</span></div>
                </div>
              </div>
            </div>
          )}

          {(mode === "create" || mode === "join") && (
            <div className="space-y-4">
              <button
                onClick={() => { setMode("home"); setError(""); }}
                className="text-zinc-500 hover:text-zinc-300 text-sm flex items-center gap-1 transition-colors"
              >
                ← Back
              </button>

              <h2 className="text-xl font-bold">
                {mode === "create" ? "Create a Room" : "Join a Room"}
              </h2>

              <div className="space-y-3">
                <div>
                  <label className="text-xs font-mono text-zinc-500 uppercase tracking-widest block mb-1.5">Your Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && (mode === "create" ? handleCreate() : handleJoin())}
                    placeholder="Enter your name..."
                    maxLength={20}
                    className="w-full bg-zinc-800 border border-zinc-700 focus:border-indigo-500 rounded-xl px-4 py-3 text-white placeholder-zinc-600 outline-none transition-colors font-mono"
                    autoFocus
                  />
                </div>

                {mode === "join" && (
                  <div>
                    <label className="text-xs font-mono text-zinc-500 uppercase tracking-widest block mb-1.5">Room Code</label>
                    <input
                      type="text"
                      value={roomCode}
                      onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                      onKeyDown={(e) => e.key === "Enter" && handleJoin()}
                      placeholder="e.g. ABC123"
                      maxLength={6}
                      className="w-full bg-zinc-800 border border-zinc-700 focus:border-indigo-500 rounded-xl px-4 py-3 text-white placeholder-zinc-600 outline-none transition-colors font-mono text-xl tracking-widest text-center uppercase"
                    />
                  </div>
                )}

                {error && (
                  <p className="text-red-400 text-sm font-mono bg-red-900/20 border border-red-800 rounded-lg px-3 py-2">
                    ⚠ {error}
                  </p>
                )}

                <button
                  onClick={mode === "create" ? handleCreate : handleJoin}
                  disabled={loading}
                  className="w-full py-4 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:bg-zinc-700 disabled:text-zinc-500 text-white font-bold text-lg transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-indigo-500/20 disabled:shadow-none disabled:scale-100"
                >
                  {loading ? (
                    <span className="flex items-center justify-center gap-2">
                      <svg className="animate-spin w-5 h-5" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                      </svg>
                      {mode === "create" ? "Setting up room..." : "Joining..."}
                    </span>
                  ) : (
                    mode === "create" ? "Create Room →" : "Join Room →"
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
