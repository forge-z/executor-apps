# Executor Apps

These apps are tools a person or an agent can deploy in Executor to run part of a workflow. Bot Memory stores facts for a bot, Money Tracker splits group expenses, Radar News collects news for review, and TV Tracker keeps a watchlist of shows and episodes.

| App | What it does | Docs | What you need |
| --- | --- | --- | --- |
| Bot Memory | Stores and retrieves facts across bot sessions. | [en](apps/bot-memory/README.md) / [pt-BR](apps/bot-memory/README.pt-BR.md) | Executor access. Optional OpenAI API key for semantic search. |
| Money Tracker | Splits group expenses and shows who owes whom. | [en](apps/money-tracker/README.md) / [pt-BR](apps/money-tracker/README.pt-BR.md) | Executor access. |
| Radar News | Collects AI, automotive, and Apple news for review. | [en](apps/radar-news/README.md) / [pt-BR](apps/radar-news/README.pt-BR.md) | Executor access. Exa API key for collection. Optional TypeSafe Jev API key for duplicate flags. |
| TV Tracker | Tracks shows, viewing progress, and recommendations. | [en](apps/tv-tracker/README.md) / [pt-BR](apps/tv-tracker/README.pt-BR.md) | Executor access. No provider accounts or API keys required. |

## How to deploy

Follow the app’s deployment and verification instructions, or give the skill to an agent with Executor management access.

- [Bot Memory skill](apps/bot-memory/SKILL.md)
- [Money Tracker skill](apps/money-tracker/SKILL.md)
- [Radar News skill](apps/radar-news/SKILL.md)
- [TV Tracker skill](apps/tv-tracker/SKILL.md)
