CREATE TABLE IF NOT EXISTS voice_agents (id text PRIMARY KEY, data jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS voice_contacts (id text PRIMARY KEY, data jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS voice_calls (id text PRIMARY KEY, data jsonb NOT NULL);
