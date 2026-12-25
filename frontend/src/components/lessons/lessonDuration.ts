/**
 * lesson.duration is a Postgres numeric column, serialized as a string
 * ("120.00", not 120) - coerce before formatting. Whole-hour durations
 * read as "N hour(s)"; anything else as whole minutes ("90 min"), never
 * the raw decimal ("120.00 min").
 */
export const formatDuration = (duration: number | string): string => {
  const minutes = Math.round(Number(duration));
  if (minutes > 0 && minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `${minutes} min`;
};
