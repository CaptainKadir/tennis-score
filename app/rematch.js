// Settings for a rematch: same players and rules, the other player serves first.
export function rematchSettings(match) {
  const s = match.settings;
  return { ...s, names: [...s.names], firstServer: 1 - s.firstServer };
}
