-- Run this in your Supabase SQL Editor

-- Rooms table
create table if not exists rooms (
  id text primary key,
  secret_word text not null,
  word_ranks jsonb not null default '{}',
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished')),
  host_name text not null,
  created_at timestamptz default now()
);

-- Players table
create table if not exists players (
  id text primary key,
  room_id text not null references rooms(id) on delete cascade,
  name text not null,
  guess_count int not null default 0,
  completed boolean not null default false,
  finished_at timestamptz,
  created_at timestamptz default now()
);

-- Guesses table
create table if not exists guesses (
  id uuid default gen_random_uuid() primary key,
  room_id text not null references rooms(id) on delete cascade,
  player_id text not null references players(id) on delete cascade,
  player_name text not null,
  word text not null,
  rank int not null,
  created_at timestamptz default now()
);

-- Indexes for performance
create index if not exists idx_players_room_id on players(room_id);
create index if not exists idx_guesses_room_id on guesses(room_id);
create index if not exists idx_guesses_player_id on guesses(player_id);

-- Enable Row Level Security
alter table rooms enable row level security;
alter table players enable row level security;
alter table guesses enable row level security;

-- RLS Policies: allow all reads and writes (the service key bypasses these, but anon key needs them for realtime)
create policy "Allow public read rooms" on rooms for select using (true);
create policy "Allow public read players" on players for select using (true);
create policy "Allow public read guesses" on guesses for select using (true);

-- Enable Realtime on all tables
-- Go to Supabase Dashboard > Database > Replication and enable:
-- rooms, players, guesses tables
