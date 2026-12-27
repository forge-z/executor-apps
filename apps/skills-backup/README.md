# Skills Backup

Versioned backup of agent skills for [Executor](https://executor.sh). Each skill is stored with its SKILL.md, its supporting files and a set of facets, so an agent can find it by project, application, kind of use or purpose, and restore any earlier version.

No provider account is needed: the app keeps everything in its own SQLite database.

| Tool | Kind | Behavior |
| --- | --- | --- |
| save | mutation | Stores a new version only when SKILL.md or a supporting file changed. Returns created, stored or unchanged. |
| search | query | Filters by agent, project, application, usage and tag, plus free text matched against metadata and SKILL.md. |
| facets | query | Lists the values in use with counts, and the skills still without facets. |
| get | query | Returns metadata, SKILL.md and files for the latest or a given version. |
| history | query | Lists the versions of one skill. |
| remove | mutation | Deletes a skill and all its versions. Always asks for approval. |

`agent` is a label, not an access boundary. Searches without it cover all profiles in the installation. Only share the installation with callers trusted to access its contents.

`save` takes a complete snapshot, not a patch. Omitting `files` saves an empty file set. `get` with a version returns that version’s content, files, note and save time, but the current skill metadata. In `history`, `files` is the length of the serialized JSON, not a file count.

## Facets

| Facet | Meaning | Examples |
| --- | --- | --- |
| agent | Profile that owns the skill | hermes, ares, atena |
| project | Product or repository it serves | pega-oferta, usinagem360 |
| application | System or service it operates | coolify, executor, github |
| usage | Kind of use | ops, deploy, debug, research, writing |
| purpose | One sentence on what it is for | free text |
| tags | Free labels | whatsapp, backup |

agent, project, application, usage and tags are stored as lowercase slugs, so the same project is never filed under two spellings.

## Limits

- SKILL.md up to 300,000 characters.
- Up to 100 supporting files, 2,000,000 characters in total, with paths relative to the skill folder.
- search returns at most 100 items; free text uses up to 8 words, all of which must match.

## Install

Give your Executor-connected agent the [installation skill](SKILL.md).
