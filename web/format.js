export const SUBJECT_NAMES = {
  tech: 'Tech, AI and science', world: 'World and politics', business: 'Business and markets', culture: 'Sports and culture',
};

export function duration(ms) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'under 1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hr` : `${Math.round(hours / 24)} days`;
}

export const ago = (time) => (Date.now() - time < 60_000 ? 'just now' : `${duration(Date.now() - time)} ago`);
