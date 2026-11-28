-- Estado operacional da camada sombra por fonte: bloqueios estruturais e disjuntor.
CREATE TABLE IF NOT EXISTS shadow_source_state (
  source_id TEXT PRIMARY KEY,
  blocked_reason TEXT,
  blocked_until_ms INTEGER NOT NULL DEFAULT 0,
  zero_rounds INTEGER NOT NULL DEFAULT 0,
  paused_until_ms INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS shadow_source_state_blocked ON shadow_source_state (blocked_until_ms);
CREATE INDEX IF NOT EXISTS shadow_source_state_paused ON shadow_source_state (paused_until_ms);
