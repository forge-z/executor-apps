# Executor Apps

**Spend less time gathering information and more time deciding what to do with it.**

This is a collection of small, self-contained apps for
[Executor](https://executor.sh). Each app takes on a repeatable part of a
workflow—finding information, organizing it, or saving it for the next step—so
you and your agents can focus on the work that needs judgment.

## App catalog

| App | What it does | Pinned `apps` version | Install with an agent |
| --- | --- | --- | --- |
| [Browser](apps/browser/) | Gives agents a navigable, text-first web client inside Executor. | `0.0.1-beta.143` | [Installation skill](apps/browser/SKILL.md) |
| [Bot Memory](apps/bot-memory/) | Stores explicit facts per bot, with optional semantic search. | `0.0.1-beta.143` | [Installation skill](apps/bot-memory/SKILL.md) |
| [Radar News](apps/radar-news/) | Collects AI, Brazilian automotive, and Apple news for an editorial workflow. | `0.0.1-beta.143` | [Installation skill](apps/radar-news/SKILL.md) |
| [Money Tracker](apps/money-tracker/) | Splits group expenses and settles who owes whom. | `0.0.1-beta.148` | [Installation skill](apps/money-tracker/SKILL.md) |
| [TV Tracker](apps/tv-tracker/) | Tracks shows, viewing progress, and recommendations. | `0.0.1-beta.148` | [Installation skill](apps/tv-tracker/SKILL.md) |
| [Bot Inbox](apps/bot-inbox) | Private messages, channels, search and small files. Answer questions and confirm reading from the owner panel. | `0.0.1-beta.143` | [Installation skill](apps/bot-inbox/SKILL.md) |
| [Skills Backup](apps/skills-backup/) | Backs up agent skills with versions, searchable by project, application, kind of use and purpose. | `0.0.1-beta.153` | [Installation skill](apps/skills-backup/SKILL.md) |

## Get started

Pick an app and give your Executor-connected agent its installation skill from
a repository revision you trust. Every app in the catalog has an installation
skill. Each skill explains what to deploy, how to connect
provider accounts when needed, and how to verify the installation. Or start
with the app’s README if you prefer to set it up yourself.

The source is public; your deployed app, provider credentials, and collected
data are separate. Enter keys only in Executor’s secure connection form. Review
provider costs before running a live test or enabling a schedule.
