// Only the printed roster moves. At-bats and notes stay in their original slot.
export function arrangeScoreRows<T extends { player: unknown }>(groups: T[][]) {
  const lines = groups.map((group, i) => group.map((row, index) => ({
    ...row, order: i + 1, index,
    code: (index < 3 ? index : index + 1) * 10 + i + 1
  })));
  const slots = lines.map(group => group.slice(0, 3));
  const extra: typeof lines[number] = [];
  lines.forEach((group, source) => {
    const overflow = group.slice(3);
    if (!overflow.length) return;
    // Prefer nearby slots, then write the selected lines in reading order.
    const free = slots.flatMap((slot, i) => slot.flatMap((row, j) =>
      j && !row.player ? [{ i, j }] : []));
    const targets = free.sort((a, b) =>
      Math.abs(a.i - source) - Math.abs(b.i - source) || b.i - a.i || b.j - a.j
    ).slice(0, overflow.length).sort((a, b) => a.i - b.i || a.j - b.j);
    targets.forEach(({ i, j }, k) => { slots[i][j] = overflow[k]; });
    extra.push(...overflow.slice(targets.length));
  });
  return { slots, extra };
}
