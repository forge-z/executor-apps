-- Radar Usinagem360: estado do app (escopo único do app).
CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  date_brt TEXT NOT NULL,
  started_at_ms INTEGER NOT NULL,
  finished_at_ms INTEGER,
  status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'failed')),
  error TEXT,
  meta_json TEXT
);
CREATE INDEX IF NOT EXISTS runs_by_date ON runs (date_brt, started_at_ms);

-- Último lote bom por dia BRT. Só um lote 'ok' promove; falha nunca escreve aqui.
CREATE TABLE IF NOT EXISTS last_good (
  date_brt TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  started_at_ms INTEGER NOT NULL
);

-- Linhas paginadas de cada lote: items, sem_data, fontes_para_agente, descartados.
CREATE TABLE IF NOT EXISTS run_rows (
  run_id TEXT NOT NULL,
  list TEXT NOT NULL,
  idx INTEGER NOT NULL,
  link TEXT,
  row_json TEXT NOT NULL,
  PRIMARY KEY (run_id, list, idx)
);

-- Histórico de falhas por fonte (source-failures.json do baseline), 14 dias.
CREATE TABLE IF NOT EXISTS source_failures (
  date_brt TEXT NOT NULL,
  source_id TEXT NOT NULL,
  PRIMARY KEY (date_brt, source_id)
);

-- Gasto Jev por dia BRT: reserva antes do envio, liquidação depois.
CREATE TABLE IF NOT EXISTS jev_spend (
  date_brt TEXT PRIMARY KEY,
  reserved_usd REAL NOT NULL DEFAULT 0,
  spent_usd REAL NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  calls INTEGER NOT NULL DEFAULT 0
);

-- Cache de respostas Jev por dia BRT e hash do payload (sem material de credencial).
CREATE TABLE IF NOT EXISTS jev_cache (
  date_brt TEXT NOT NULL,
  k TEXT NOT NULL,
  resp_json TEXT NOT NULL,
  PRIMARY KEY (date_brt, k)
);
