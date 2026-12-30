/** "5 minutes ago": how long, and no day or hour, which only the server may work out (docs/ARCHITECTURE.md §7). */
export function howLongAgo(instant: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(instant).getTime()) / 60000);
  if (minutes < 1) return 'just now';
  const [n, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 24 * 60 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / (24 * 60)), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}
