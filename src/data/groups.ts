/** CelesTrak GP groups we load. Order matters: earlier groups give a satellite its display category. */
export const GROUPS = [
  { id: 'stations', label: 'Space stations', color: '#ffd166' },
  { id: 'visual', label: 'Brightest', color: '#ff9f6b' },
  { id: 'weather', label: 'Weather', color: '#6bd5ff' },
  { id: 'gps-ops', label: 'GPS', color: '#9bff8f' },
  { id: 'starlink', label: 'Starlink', color: '#b79bff' },
  { id: 'active', label: 'Other active', color: '#8a96ad' },
] as const;

export type GroupId = (typeof GROUPS)[number]['id'];

export const GROUP_IDS: GroupId[] = GROUPS.map((g) => g.id);

export function isGroupId(value: string): value is GroupId {
  return (GROUP_IDS as string[]).includes(value);
}
