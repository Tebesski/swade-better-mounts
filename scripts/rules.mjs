export function ridingCap(fighting, riding = { sides: 4, modifier: -2 }) {
  const lower = riding.sides < fighting.sides ||
    (riding.sides === fighting.sides && riding.modifier < fighting.modifier);
  if (!lower) return null;
  return { sides: riding.sides, adjustment: riding.modifier - fighting.modifier };
}

export function weaponReach({ reach, range }, flags = []) {
  const stat = Number(reach);
  let points = Number.isFinite(stat) ? Math.max(0, Math.floor(stat)) : 0;
  const fromRange = /^reach\s*(?:(\+)?\s*(\d+))?$/i.exec(String(range ?? "").trim());
  if (fromRange) points = Math.max(points, Number(fromRange[2] ?? 1) + Number(!!fromRange[1]));
  for (const flag of flags) {
    if (flag === "reach") points = Math.max(points, 1);
    const bonus = /^reach[+-](\d+)$/.exec(flag);
    if (bonus) points = Math.max(points, 1 + Number(bonus[1]));
  }
  return points;
}

export function mountedMeleePenalty(attackerScale, mountScale, reach) {
  return Math.max(0, mountScale - attackerScale - 2 * reach);
}
