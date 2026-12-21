// Cupos de un producto. left = null cuando no tiene límite.
export function seats(p) {
  const total = Number(p?.seats_total) || 0;
  if (!total) return { left: null, soldOut: false };
  const left = Math.max(0, total - (Number(p.seats_taken) || 0));
  return { left, soldOut: left === 0 };
}
