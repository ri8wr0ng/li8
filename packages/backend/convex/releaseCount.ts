export function newCount(series: {
  chapter: number;
  season?: number;
  releasedChapter?: number;
  releasedSeason?: number;
}): number {
  const { chapter, season, releasedChapter, releasedSeason } = series;
  if (releasedChapter === undefined) return 0;
  if (releasedSeason !== undefined && season !== undefined && releasedSeason !== season) {
    return releasedSeason > season ? releasedChapter : 0;
  }
  return Math.max(0, Math.floor(releasedChapter) - Math.floor(chapter));
}
