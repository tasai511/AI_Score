type Props = {
  slots: Record<string, number | "!">;
  points: Record<string, {x: number; y: number}>;
};

// The cap already announces the batting order. Only the list changes it.
export function BattingBadges({ slots, points }: Props) {
  return <>
    {Object.entries(slots).map(([pos, number]) => {
      const point = points["position-" + pos];
      if (!number || !point) return null;
      return <span key={pos} className="field-order-badge" aria-hidden="true"
        data-unassigned={number === "!" || undefined} data-side={["5","6","7"].includes(pos) ? "left" : "right"}
        style={{ left: point.x / 1254 * 100 + "%", top: point.y / 1380 * 100 + "%" }}>
        <b>{number}</b>
      </span>;
    })}
  </>;
}
