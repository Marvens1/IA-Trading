export function calculatePaperPerformance(account, snapshot) {
  const costBasis = account.positions.reduce((sum, position) => sum + position.quantity * position.entryPrice, 0);
  const realized = account.cash + costBasis - account.initialCapital;
  const positions = account.positions.map((position) => {
    const price = snapshot?.prices?.[position.asset];
    const cost = position.quantity * position.entryPrice;
    const hasPrice = Number.isFinite(price) && price > 0;
    const value = hasPrice ? position.quantity * price : null;
    const unrealized = hasPrice ? value - cost : null;
    return {
      ...position,
      currentPrice: hasPrice ? price : null,
      value,
      unrealized,
      unrealizedPercent: unrealized === null || cost === 0 ? null : unrealized / cost * 100,
    };
  });
  const hasAllPrices = positions.every((position) => position.value !== null);
  const unrealized = hasAllPrices ? positions.reduce((sum, position) => sum + position.unrealized, 0) : null;
  const total = unrealized === null ? null : realized + unrealized;
  const equity = total === null ? null : account.initialCapital + total;
  return {
    positions,
    equity,
    realized,
    unrealized,
    total,
    totalPercent: total === null || account.initialCapital === 0 ? null : total / account.initialCapital * 100,
  };
}

export function formatPaperResult(value, percent = false) {
  if (value === null || !Number.isFinite(value)) return "—";
  const rounded = Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100;
  const sign = rounded === 0 ? "" : value > 0 ? "+" : "−";
  return percent
    ? `${sign}${rounded.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`
    : `${sign}${rounded.toLocaleString("fr-FR", { style: "currency", currency: "USD" })}`;
}

export function paperResultClass(value) {
  if (value === null || !Number.isFinite(value) || Math.abs(value) < 0.005) return "neutral";
  return value > 0 ? "gain" : "loss";
}
