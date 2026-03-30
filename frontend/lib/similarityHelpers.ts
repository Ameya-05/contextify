export function getRankLabel(rank: number): string {
  if (rank === 0)   return "🎉 YOU GOT IT!";
  if (rank <= 5)    return "🔥 Scorching hot!";
  if (rank <= 15)   return "♨️ Very hot";
  if (rank <= 50)   return "🌡️ Hot";
  if (rank <= 150)  return "☀️ Warm";
  if (rank <= 300)  return "🌤️ Lukewarm";
  if (rank <= 500)  return "🌥️ Cool";
  if (rank <= 700)  return "❄️ Cold";
  return "🧊 Freezing";
}

export function getRankColor(rank: number): string {
  if (rank === 0)   return "text-yellow-300 bg-yellow-900/40 border-yellow-500";
  if (rank <= 5)    return "text-red-300 bg-red-900/40 border-red-500";
  if (rank <= 15)   return "text-orange-300 bg-orange-900/40 border-orange-500";
  if (rank <= 50)   return "text-amber-300 bg-amber-900/40 border-amber-500";
  if (rank <= 150)  return "text-yellow-300 bg-yellow-900/30 border-yellow-600";
  if (rank <= 300)  return "text-lime-300 bg-lime-900/30 border-lime-600";
  if (rank <= 500)  return "text-cyan-300 bg-cyan-900/30 border-cyan-600";
  if (rank <= 700)  return "text-blue-300 bg-blue-900/30 border-blue-600";
  return "text-slate-400 bg-slate-800/50 border-slate-600";
}