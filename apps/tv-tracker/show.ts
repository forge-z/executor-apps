export type ShowRow = {
  id: string; title: string; status: string; stopped_season: number | null;
  stopped_episode: number | null; released_season: number | null;
  released_episode: number | null; genre: string; platform: string;
  note: string; position: number; updated_at: number;
};

// The Show schema uses optional numbers (not nulls) and no database metadata.
export function toShow(row: ShowRow) {
  return {
    id: row.id, title: row.title, status: row.status,
    ...(row.stopped_season === null ? {} : { stoppedSeason: row.stopped_season }),
    ...(row.stopped_episode === null ? {} : { stoppedEpisode: row.stopped_episode }),
    ...(row.released_season === null ? {} : { releasedSeason: row.released_season }),
    ...(row.released_episode === null ? {} : { releasedEpisode: row.released_episode }),
    genre: row.genre, platform: row.platform, note: row.note,
  };
}
