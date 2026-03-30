# Contexto Multiplayer — NLP Edition

A real-time multiplayer word-guessing game inspired by the popular game *Contexto*. Players compete to find the secret word by submitting guesses. Guesses are ranked by their **semantic similarity** to the secret word, powered by actual machine learning embeddings, FAISS vector search, and a robust 100,000+ word vocabulary.

## Features
- **Real-Time Multiplayer:** Full synchronization using Supabase Realtime so everyone in a room sees guesses instantly.
- **Accurate Semantics:** Uses `BAAI/bge-large-en-v1.5` for high-quality dense vector word embeddings.
- **Lightning Fast Lookups:** Next.js defers similarity logic to a FastAPI backend powered by FAISS (Facebook AI Similarity Search) to calculate exact embedding distances across the ~100k word vocabulary in milliseconds.
- **Memory Caching:** Once a room is created, the semantic rankings are precomputed and cached in the Python backend memory, ensuring O(1) lookup times for every player guess.

---

## Architecture

1. **Frontend & Standard API:** Next.js 14 with TypeScript, TailwindCSS, and React.
2. **Database:** Supabase (Postgres + Realtime). Stores active rooms, shared game states, and player guesses.
3. **NLP Engine (FastAPI + FAISS):** `faiss_service.py` runs a standalone Python microservice.

### Flow Diagram

```text
Room Created (Next.js)
     │
     ▼
POST /precompute (FastAPI)  ───┐
     │                         │ 1. Embed `secret_word` (bge-large-en-v1.5)
     │                         │ 2. Query FAISS index (`vocab_index.faiss`)
     │                         │ 3. Generate sorted integer ranks 1..N
     ▼                         │ 4. Cache { secret_word: { word: rank } } in Memory
Room Opens <───────────────────┘

Player Guesses (Next.js)
     │
     ▼
POST /rank (FastAPI)     ← O(1) Cache hit to get exact integer rank
     │
     ▼
Return rank to Next.js API
     │
     ▼
Save Guess to Supabase → Broadcast to All Players in Room
```

---

## Setup Instructions

This project requires both a Node.js frontend/backend environment and a Python machine learning environment.

### 1. Python Environment (NLP Service)

You must run the embedding service so the Next.js API can retrieve the FAISS similarity scores. 

```bash
# Recommended: Create a Python virtual environment
python -m venv venv

# Activate the venv (Windows)
venv\Scripts\activate
# Activate the venv (Mac/Linux)
# source venv/bin/activate

# Install the required modeling and API dependencies
pip install faiss-cpu numpy sentence_transformers fastapi uvicorn pydantic

# (Optional) Regenerate the vocabulary and FAISS index
# This is only needed if you want to rebuild the 100k vocabulary embeddings!
# python scripts/generate_100k_vocab.py

# Start the NLP FastAPI service (defaults to port 8000)
uvicorn faiss_service:app --host 0.0.0.0 --port 8000
```

### 2. Node Setup (Next.js)

In a **new terminal window**, install the dependencies for the web application:

```bash
npm install
```

### 3. Environment Variables

Create your local `.env` configuration template:

```bash
cp .env.example .env.local
```

Fill in `.env.local` to point to Supabase:
- `NEXT_PUBLIC_SUPABASE_URL` — your Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — your Supabase public anon key
- `SUPABASE_SERVICE_KEY` — your Supabase service role key (for server actions)

### 4. Supabase Database Setup

Go to your Supabase project and execute the SQL schema provided in `supabase-schema.sql` via the SQL Editor. This will set up the `rooms`, `guesses`, and proper realtime replications.

### 5. Run the Website

Start the Next.js development server:

```bash
npm run dev
```

Navigate to `http://localhost:3000` to create a multiplayer room and start guessing against the NLP engine!

---

## Tech Stack
- **Next.js 14** — App Router, API Routes, React, TypeScript
- **Tailwind CSS** — Fluid UI styling
- **Supabase** — Postgres, Realtime WebSockets
- **Python / FastAPI** — Dedicated Machine Learning microservice
- **Sentence-Transformers** — Hugging Face sentence embeddings model `BAAI/bge-large-en-v1.5`
- **FAISS** — Ultra-fast CPU/GPU vector similarity searching
