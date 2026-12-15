const TYPES = Object.freeze({
  general: { label: "Middleman Geral", shortLabel: "Geral", emoji: "🤝" },
  robux: { label: "Middleman Robux", shortLabel: "Robux", emoji: "🏛️" },
  nitro: { label: "Middleman Nitro Gift", shortLabel: "Nitro Gift", emoji: "🎁" },
});

function calculateFee(type, amount) {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new RangeError("O valor precisa ser maior que zero.");
  }

  switch (type) {
    case "general":
      if (amount < 100) return 10;
      if (amount <= 500) return 50;
      if (amount < 1000) return 120;
      return 450;
    case "robux":
      return amount * 0.05;
    case "nitro":
      return 3;
    default:
      throw new RangeError("Tipo de negociação inválido.");
  }
}

function money(value) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value);
}

module.exports = { TYPES, calculateFee, money };
