// Player names are pre-recorded clips; the id doubles as the clip id.
export const NAME_OPTIONS = [
  { id: 'player-one', label: 'Player 1' },
  { id: 'player-two', label: 'Player 2' },
  { id: 'wilson', label: 'Wilson' },
  { id: 'yonex', label: 'Yonex' },
  { id: 'artengo', label: 'Artengo' },
  { id: 'decathlon', label: 'Decathlon' },
];
export const DEFAULT_NAMES = ['player-one', 'player-two'];

export const nameId = (match, side) => (match.settings.names ?? DEFAULT_NAMES)[side];
export const nameLabel = (match, side) => NAME_OPTIONS.find(o => o.id === nameId(match, side))?.label ?? DEFAULT_NAMES[side];
export const validNames = (a, b) => a !== b && [a, b].every(id => NAME_OPTIONS.some(o => o.id === id));
