// Only the printed roster moves. At-bats and notes stay in their original slot.
export function arrangeScoreRows<T extends { player: unknown }>(groups: T[][]) {
  const lines = groups.map((group, i) => group.map((row, index) => ({
    ...row, order: i + 1, index,
    code: (index < 3 ? index : index + 1) * 10 + i + 1
  })));
  const slots = lines.map(group => group.slice(0, 3));
  const extra = lines.flatMap(group => group.slice(3));
  if (extra.length <= 2) {
    while (extra.length) {
      const row = extra[0];
      // Prefer the last free line of the next slot, wrapping after number nine.
      for (let offset = 1; offset < slots.length; offset++) {
        const target = slots[(row.order - 1 + offset) % slots.length];
        const free = !target[2].player ? 2 : !target[1].player ? 1 : -1;
        if (free < 0) continue;
        target[free] = row;
        extra.shift();
        break;
      }
      if (extra[0] === row) break;
    }
  }
  return { slots, extra };
}
