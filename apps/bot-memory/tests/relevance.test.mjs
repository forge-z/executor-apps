// Relevance fixture: a fixed table of (query, expected keys) over realistic memory keys, scored as precision@5.
// Lexical mode is the real ranking with no provider. Semantic mode uses a SIMULATED embedding model (below);
// its numbers show ranking behaviour under assumed cosine ranges, not the quality of OpenAI's vectors.
// The floors sit just under the measured values; set RELEVANCE_MIN_LEXICAL/SEMANTIC=0 to measure another ranking.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test, { beforeEach } from 'node:test';
import { createAppHandler, hostContext } from 'apps/host';
import app from '../build/index.js';

const migrations = new URL('../migrations/', import.meta.url);
const files = readdirSync(migrations).filter(name => name.endsWith('.sql')).sort().map(name => ({
  path: 'migrations/' + name, content: readFileSync(new URL(name, migrations), 'utf8'),
}));

const memories = [
  ['pref.escrita', 'Responder em português do Brasil, com frases curtas e diretas, sem emojis.'],
  ['pref.commits', 'Mensagens de commit em inglês, no formato Conventional Commits (feat:, fix:, docs:).'],
  ['pref.relatorios', 'Relatórios finais em português, com arquivos e linhas clicáveis e riscos no fim.'],
  ['pref.revisao', 'Na revisão de código, listar achados por severidade e citar arquivo:linha.'],
  ['pref.idioma_codigo', 'Nomes de variáveis, comentários e documentação do código sempre em inglês.'],
  ['pi-bot.entrega_fluxo', 'Toda mudança vai numa branch própria; abrir PR, esperar o CI verde e fazer merge por squash. Nunca push direto na main.'],
  ['pi-bot.testes', 'Rodar só o arquivo de teste afetado com node --import tsx --test; nunca o npm test inteiro na sandbox.'],
  ['pi-bot.deploy', 'O deploy do pi-bot é feito com docker compose no servidor principal, usando scripts/compose-up.sh.'],
  ['pi-bot.modelo_padrao', 'O modelo padrão do pi-bot é o sonnet; tarefas longas podem usar opus.'],
  ['pi-bot.memoria_backend', 'O pi-bot usa o Bot Memory do Executor como backend de memória, com recall só em perguntas sobre o passado.'],
  ['pi-bot.lint', 'Antes de commitar, rodar npm run check, npm run lint e prettier nos arquivos tocados.'],
  ['pi-bot.telegram', 'O canal principal do pi-bot é o Telegram; o WhatsApp via Baileys está em teste.'],
  ['infra.servidor_principal', 'Servidor principal: VPS Hetzner CX32 em Falkenstein com Ubuntu 24.04, acesso só por Tailscale.'],
  ['infra.backup', 'Backup diário do Postgres às 03:00 para um bucket R2, com retenção de 14 dias.'],
  ['infra.dns', 'O DNS é gerenciado na Cloudflare; registros novos exigem proxy ativado.'],
  ['infra.monitoramento', 'Alertas de healthcheck a cada 5 minutos vão para o grupo de operações no Telegram.'],
  ['infra.porta_api', 'A API interna escuta na porta 8787 atrás do nginx, que termina o TLS.'],
  ['infra.ssh', 'Login SSH só com chave ed25519; senha desativada e root bloqueado.'],
  ['projeto.bot_memory.limites', 'O Bot Memory guarda até 300 fatos de no máximo 600 caracteres e o recall devolve até 5.'],
  ['projeto.bot_memory.banco', 'Decidimos manter SQLite no Bot Memory em vez de Postgres ou banco vetorial.'],
  ['projeto.tv_tracker', 'O TV Tracker é um template no executor-apps para acompanhar séries; a interface é em inglês.'],
  ['projeto.embeddings', 'Embeddings com OpenAI text-embedding-3-small em 256 dimensões; Gemini fica para depois.'],
  ['projeto.executor_apps.ci', 'No executor-apps, cada app tem seu próprio npm test e npm run check.'],
  ['agenda.reuniao_semanal', 'Reunião de planejamento toda segunda-feira às 10h com o time.'],
  ['agenda.horario_silencio', 'Não mandar mensagens depois das 22h, exceto em caso de incidente.'],
  ['agenda.ferias', 'Férias de 15 a 30 de dezembro; nesse período só incidentes críticos.'],
  ['pessoal.cafe', 'Toma café coado sem açúcar.'],
  ['pessoal.pet', 'Tem um cachorro vira-lata caramelo chamado Biscoito.'],
  ['pessoal.cidade', 'Mora em Florianópolis, fuso horário de Brasília.'],
  ['pessoal.esporte', 'Corre 5 km três vezes por semana, de manhã cedo.'],
  ['ferramentas.editor', 'Usa o VS Code com tema escuro e modo Vim.'],
  ['ferramentas.terminal', 'Terminal: Ghostty com zsh e tmux.'],
  ['ferramentas.navegador', 'Navegador padrão é o Firefox, com uBlock Origin.'],
  ['decisao.licenca', 'Os projetos open source usam licença MIT.'],
  ['decisao.node_versao', 'Padronizamos Node.js 24 em todos os repositórios.'],
  ['decisao.sem_vector_db', 'Nada de banco vetorial dedicado por enquanto; força bruta basta para 300 memórias.'],
];

// Queries are shaped like what Pi Bot actually sends: the whole user turn, trigger phrase included
// (src/memory-executor.ts PAST_CONTEXT), plus a few short keyword queries a bot could send directly.
const queries = [
  ['Você se lembra como combinamos o fluxo de entrega?', ['pi-bot.entrega_fluxo']],
  ['Do you remember how I like you to write?', ['pref.escrita']],
  ['Qual foi a nossa decisão sobre o banco de dados?', ['projeto.bot_memory.banco', 'decisao.sem_vector_db']],
  ['O que combinamos sobre o formato das mensagens de commit?', ['pref.commits']],
  ['Você se lembra qual é a porta da API interna?', ['infra.porta_api']],
  ['como decidimos rodar os testes do pi-bot?', ['pi-bot.testes']],
  ['Do you remember where the backups go?', ['infra.backup']],
  ['você lembra que horas é a reunião semanal?', ['agenda.reuniao_semanal']],
  ['Qual é o nome do meu cachorro, você se lembra?', ['pessoal.pet']],
  ['Você se lembra de qual servidor usamos e como acessar?', ['infra.servidor_principal']],
  ['O que decidimos sobre embeddings?', ['projeto.embeddings']],
  ['Como combinamos de fazer o deploy?', ['pi-bot.deploy']],
  ['Do you remember the rule about messages late at night?', ['agenda.horario_silencio']],
  ['qual foi a decisão sobre a versão do Node?', ['decisao.node_versao']],
  ['Você se lembra que editor eu uso?', ['ferramentas.editor']],
  ['deploy', ['pi-bot.deploy']],
  ['backup', ['infra.backup']],
  ['ssh', ['infra.ssh']],
  ['limites do bot memory', ['projeto.bot_memory.limites']],
  ['Como combinamos de revisar o código?', ['pref.revisao']],
  ['Lembra do limite de tamanho de cada fato?', ['projeto.bot_memory.limites']],
  ['você se lembra como prefiro os relatórios?', ['pref.relatorios']],
  ['Do you remember which terminal I use?', ['ferramentas.terminal']],
  ['o que decidimos sobre banco vetorial?', ['decisao.sem_vector_db', 'projeto.bot_memory.banco']],
  ['como ficou a nossa decisão de licença?', ['decisao.licenca']],
];

// Simulated embedding model, fixed before measuring. Cosine = shared mass of four components:
// a baseline every text has (unrelated pairs ≈ 0.2, like real models), the key namespace as topic,
// the target fact's concept (the model "understands" what a query is about), and hashed
// 5-character stems so morphology partly overlaps (escrevo ≈ escrita is NOT modelled; backups ≈ backup is).
const weights = { base: 0.20, topic: 0.15, concept: 0.25, stems: 0.40 };
const topics = [...new Set(memories.map(([key]) => key.split('.')[0]))];
const concepts = new Map(memories.map(([key], i) => [key, i]));
const stems = text => (text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [])
  .map(token => token.slice(0, 5));
function hash(value) {
  let h = 2166136261;
  for (const char of value) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return h >>> 0;
}
function simulatedVector(text, keys) {
  const v = new Array(256).fill(0);
  const add = (axis, amount) => { v[axis] += amount; };
  add(0, Math.sqrt(weights.base));
  for (const key of keys) add(1 + topics.indexOf(key.split('.')[0]), Math.sqrt(weights.topic / keys.length));
  for (const key of keys) add(16 + concepts.get(key), Math.sqrt(weights.concept / keys.length));
  const bag = stems(text);
  for (const stem of bag) add(64 + (hash(stem) % 192), Math.sqrt(weights.stems / bag.length));
  return v;
}
const embeddingKeys = new Map([
  ...memories.map(([key, text]) => [text, [key]]),
  ...queries.map(([query, expected]) => [query, expected]),
]);

let respond;
beforeEach(t => {
  respond = () => { throw new Error('Unexpected synthetic fetch'); };
  t.mock.method(globalThis, 'fetch', async (url, init) => respond(await new Response(init.body).json()));
});
const vectorReply = input => Response.json({
  model: 'text-embedding-3-small',
  data: [{ index: 0, embedding: simulatedVector(input, embeddingKeys.get(input) ?? []) }],
});

async function host(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let depth = 0;
  const storage = {
    sql: {
      exec(sql, ...bindings) {
        const empty = { columnNames: [], rowsRead: 0, rowsWritten: 0, toArray: () => [] };
        if (sql.trim().includes(';') && !bindings.length) {
          db.exec(sql);
          return empty;
        }
        const statement = db.prepare(sql);
        const columnNames = statement.columns().map(column => column.name);
        if (!columnNames.length) return { ...empty, rowsWritten: Number(statement.run(...bindings).changes) };
        const rows = statement.all(...bindings).map(row => ({ ...row }));
        return { ...empty, columnNames, rowsRead: rows.length, toArray: () => rows };
      },
    },
    transactionSync(work) {
      const savepoint = 'relevance_' + depth++;
      db.exec('SAVEPOINT ' + savepoint);
      try {
        const result = work();
        db.exec('RELEASE ' + savepoint);
        return result;
      } catch (error) {
        db.exec('ROLLBACK TO ' + savepoint + '; RELEASE ' + savepoint);
        throw error;
      } finally {
        depth--;
      }
    },
  };
  const handle = createAppHandler(app);
  async function success(payload, accounts = { openai: [] }) {
    const response = await handle(new Request('https://executor.local/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }), { ...hostContext({ app: accounts, user: {} }), storage, files });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body.error));
    return body.value;
  }
  const requirements = await success({ operation: 'requirements' });
  await success({ operation: 'migrate' });
  const accounts = {
    openai: [{
      id: 'acc_relevance', provider: requirements.accounts.app.openai.definition, method: 'apiKey',
      fields: { key: 'dummy-offline-fixture' },
    }],
  };
  return {
    accounts,
    retain: (input, linked) => success({ operation: 'call', tool: 'retain', kind: 'mutation', input }, linked),
    recall: (input, linked) => success({ operation: 'call', tool: 'recall', kind: 'query', input }, linked),
  };
}

async function seeded(t, withVectors) {
  const h = await host(t);
  respond = body => vectorReply(body.input);
  for (const [key, text] of memories) {
    const saved = await h.retain({ key, text }, withVectors ? h.accounts : undefined);
    assert.equal(saved.status, 'stored');
    assert.equal(saved.embedding, withVectors ? 'stored' : 'missing_account');
  }
  return h;
}

async function measure(h, linked, mode) {
  let precision = 0;
  let hits = 0;
  const misses = [];
  for (const [query, expected] of queries) {
    const result = await h.recall({ query, limit: 5 }, linked);
    assert.equal(result.mode, mode);
    const keys = result.results.map(row => row.key);
    const relevant = keys.filter(key => expected.includes(key)).length;
    precision += keys.length ? relevant / keys.length : 0;
    hits += relevant / expected.length;
    if (relevant < expected.length) misses.push(`${JSON.stringify(query)} -> [${keys.join(', ')}]`);
  }
  return { precisionAt5: precision / queries.length, recallAt5: hits / queries.length, misses };
}

function report(t, label, { precisionAt5, recallAt5, misses }) {
  const line = `RELEVANCE ${label}: precision@5=${precisionAt5.toFixed(3)} recall@5=${recallAt5.toFixed(3)} ` +
    `(${queries.length} queries, ${memories.length} memories)`;
  t.diagnostic(line);
  console.log(line);
  if (process.env.RELEVANCE_VERBOSE) for (const miss of misses) console.log('  miss ' + miss);
}

test('relevance fixture, lexical mode (no provider)', async t => {
  const h = await seeded(t, false);
  const score = await measure(h, undefined, 'lexical');
  report(t, 'lexical', score);
  assert.ok(score.precisionAt5 >= Number(process.env.RELEVANCE_MIN_LEXICAL ?? 0.70), String(score.precisionAt5));
});

test('relevance fixture, semantic mode (simulated embeddings)', async t => {
  const h = await seeded(t, true);
  const score = await measure(h, h.accounts, 'semantic');
  report(t, 'semantic (simulated)', score);
  assert.ok(score.precisionAt5 >= Number(process.env.RELEVANCE_MIN_SEMANTIC ?? 0.75), String(score.precisionAt5));
});
