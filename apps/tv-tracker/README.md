English · [Português](README.pt-BR.md)

# TV Tracker

An Executor app template for tracking shows, seasons, and episodes.

## Features

- Organize shows into four groups: watching, pending, up to date, and finished.
- Store where you stopped and the latest released season.
- Record genre, platform, and free-form notes.
- Mark each episode as watched individually.
- Keep recommendations with a reason. Use `addSuggestion` to set a platform and source.
- Persist shows, episodes, and recommendations in the app's own database.

## Installation

Follow the [installation skill](SKILL.md) to create a new Executor app using the files in this directory. Check that your Executor server supports the `apps` version pinned in `package.json`. The app requires no provider accounts or API keys.

This template contains no shows, episodes, or recommendations. The migrations create empty tables only.

## Verification

After deploying, call `listShows`, `listSuggestions`, and `listEpisodes`. Each one should return an empty array. To test the episode checkbox, add a show through the UI, open **Episodes**, select **Add episode**, and mark the episode as watched.
