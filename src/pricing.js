const TYPES = Object.freeze({
  general: { label: "Geral", emoji: "🤝" },
  robux: { label: "Robux", emoji: "🎁" },
  nitro: { label: "Nitro Gift", emoji: "🏛️" },
});

function calculateFee(type, amount) {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new RangeError("O valor precisa ser maior que zero.");
  }

  switch (type) {
    case "general":
      return amount < 100 ? 10 : amount * 0.1;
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
