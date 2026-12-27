export function formatTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toISOString().replace('T', ' ').slice(0, 19) + 'Z';
}

export const shortHash = (hash: string | null) => (hash ? `${hash.slice(0, 10)}…` : '—');
