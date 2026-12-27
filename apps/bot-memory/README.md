English · [Português](README.pt-BR.md)

# Bot Memory

Give a bot a small, persistent store for facts it should remember across sessions. Deploy one private copy per bot. Each installation has its own SQLite database, and its bot connection must be scoped to `retain` and `recall`.

See the [installation skill](SKILL.md) for deployment and verification.

Each `reflect` synthesis incurs an OpenAI charge. Exclude `reflect` from bot connections and expose only `retain` and `recall`.

| Tool | Input | Behavior |
| --- | --- | --- |
| `retain` | `{ key, text, expectedRevision? }` | Stores or corrects a fact. A correction keeps the previous revision for human review. An identical repeat skips embedding and adds no revision. A forgotten key returns `forgotten` with embedding `not_attempted`, even when `expectedRevision` is supplied. For other valid requests with `expectedRevision`, a mismatch returns `stale_revision` without a write or a provider call (0 means the key must not exist yet). |
| `recall` | `{ query, limit?, explain? }` | Returns matching current facts with the search mode. Set `explain: true` for score components, center and floor. The default limit is 3, up to 5. The query embedding has a 1.2 s timeout. On any provider failure or timeout, `recall` returns lexical results. |

`recall` searches the key and the text of each current fact. Words are matched accent- and case-insensitively. A token of at least four characters earns partial credit when it is a prefix of the other token (`backup`/`backups`). Tokens can include letters and digits. Each word is weighted by how few facts contain it, so a namespace that many keys share (`pi-bot.`) counts little. A query word that no fact contains still counts toward the total, so a fact matching one word of a four-word question gets partial credit, not full credit. With usable embeddings, similarity above the query's median adds a bonus. A fact qualifies for ranking if it has a lexical match or a usable vector for comparison with the query. If the best score is zero, recall returns no results. Otherwise, the app drops results scoring under half of the best score, then applies the result limit. `tests/relevance.test.mjs` measures precision@5 and recall@5 on a fixed table of queries. `node tests/ranking-baseline.mjs` (after a build) requires the optional, private `tests/fixtures/local-memory.json`. It is not in the repository. Without it, the baseline and fixture-based vector tests skip. Never commit the fixture or its reports.

Each installation holds up to 300 current keys. Facts are limited to 600 Unicode code points, queries to 300. Only explicit corrections create history, and `recall` searches only current facts. Do not store secrets or sensitive conversation data.

Each installation holds up to 1,000 history rows. At that limit, a correction returns `full` without changing the fact or its history. An approved `admin.forget` frees the space used by that fact’s history.

Word matching works with no API key. Optional semantic search uses OpenAI `text-embedding-3-small` and requires exactly one linked OpenAI account. **OpenAI is the only embedding provider this app supports**: it declares a single `openai` requirement, and Gemini or any other provider means forking the app. Link a key only in Executor’s secure account form. If enabled, fact and query text may be sent to OpenAI and incur charges. Saved facts are still searchable by words when embedding is unavailable. An operator runs `admin.reindex` to backfill facts saved without an embedding.

`admin.reindex { onlyMissing?, limit?, cursor? }` processes up to `limit` candidates (default 10, at most 20) in key order and stops at the first provider failure. By default it selects only facts without a usable vector, including unreadable legacy vectors. Before each request it rechecks the revision and eligibility. A correction or deletion cannot recall a request already sent, but its result is discarded.

`attempted` counts provider attempts, including failures. `stored` counts saved vectors. `superseded` includes candidates skipped before dispatch (corrected, forgotten or already backfilled in missing-only mode) and results discarded after dispatch. A skipped candidate advances the page without increasing `attempted`. `remaining` counts unprocessed candidates from the original selection, including any failed attempt. `nextCursor` advances past processed keys, never past a failure, and is null at the end. A later pass can pick up new revisions. Continue only while `remaining` is above 0 and `embedding` is `used`. On an account or provider error, stop and resolve it before resuming; `remaining` alone does not imply progress. With `onlyMissing: false`, pass `nextCursor` back to page through a full re-embed. It needs no approval because it deletes nothing, but each call can incur OpenAI charges. Like the other admin tools, keep it out of bot connections.

## Human review and forget

Open the private panel through authenticated Executor to list, filter, and review facts. The panel only calls `admin.list`, which returns exact keys, text, revisions, and each fact’s previous revision numbers and text, newest first. Results are sorted by key and paged after the last key, 25 rows by default and at most 50 per request. Filtering is a literal, case-sensitive substring search on the current key or text, not the history. Each page reflects the database at read time, so concurrent writes can change later pages. The panel keeps one page of facts at a time.

1. Select **Review…** to see the exact fact text, key, current revision, and any previous revisions. Use the JSON shown there for the two `admin.forget` arguments, `key` and `expectedRevision`.
2. In the same app’s native Executor **Tools** tab, run `admin.forget` with those arguments. Executor shows the saved operation and inputs and resumes the call only after the operator approves. The tool declares `always()` approval. Executor rejects approval-required calls from custom app pages. [Tools and approvals](https://executor.sh/docs/concepts/tools-and-approvals)
3. After the approved call finishes, return to the panel and select **Refresh results** to reload the current list.

`admin.forget` deletes the current row with its text and embedding, deletes its revision history, and writes a key-only tombstone in the same transaction. A corrected row returns `stale_revision`, and a replay returns `already_forgotten`. List, forget, and a `retain` blocked by a tombstone make no provider calls.

All admin operations are in the shared tools router in `apps@0.0.1-beta.143`. The app cannot distinguish a human browser from other callers at the operation level. **Before deployment or activation, exclude `admin.*` from every bot connection that can reach the app. Replace any `all` policy with an explicit selection of `retain` and `recall`, then verify actual access using the scoped client. Hold rollout if Executor cannot enforce the selection.** A private app and the review dialog do not enforce that tool boundary.

Forgetting is a logical SQLite deletion, with no restore flow. It does not purge database page remnants, backups, provider records, or copies already read. Keep migrations `0002` and `0003` and history- and tombstone-aware writers active. Builds from before `0003` ignore history, and builds from before `0002` ignore tombstones. Restoring a pre-forget snapshot can undo the fence. The fence covers only the exact key; preventing stale suggestions under different keys depends on stable Pi Bot keys and queue fencing in PR2.

## Deployment files

- `index.ts`, `package.json`
- `migrations/0001_memory.sql`, `migrations/0002_memory_tombstones.sql`, `migrations/0003_memory_history.sql`
- `src/openai.ts`, `src/admin-schema.ts`, `src/rank.ts`
- `ui/index.html`, `ui/main.tsx`, `ui/style.css`

## Develop

With Node.js 24 and npm, install the pinned dependencies with `npm ci --ignore-scripts`. Run `npm run check` and `npm test` from this directory. The commands type-check and compile the browser module against the pinned SDK. Tests use the Executor SDK host, disposable SQLite, and synthetic provider responses with no network or credentials. They cover upgrades from seeded `0001` and `0002`, revision history, list pagination and filtering, exact delete and rollback, stale revisions, replay, tombstone fencing, and approval-required host behavior. Verify the authenticated panel, native Tools tab approval, and bot connection scope on a disposable private hosted installation before rollout.
