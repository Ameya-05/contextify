import Link from "next/link";

export default function NotFound() {
  return (
    <main className="min-h-screen grid-bg flex items-center justify-center p-4">
      <div className="text-center">
        <div className="text-6xl mb-4">🔍</div>
        <h1 className="text-3xl font-black mb-2">Room Not Found</h1>
        <p className="text-zinc-400 mb-6">That room doesn't exist or has expired.</p>
        <Link
          href="/"
          className="px-6 py-3 bg-indigo-500 hover:bg-indigo-400 text-white font-bold rounded-xl transition-all hover:scale-105"
        >
          ← Back to Home
        </Link>
      </div>
    </main>
  );
}
