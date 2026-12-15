const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "middleman-test-"));
process.env.DISCORD_TOKEN = "test-token";
process.env.GUILD_ID = "test-guild";
process.env.DATABASE_PATH = path.join(temporaryDirectory, "test.sqlite");

const database = require("../src/database");
const { calculateFee } = require("../src/pricing");
const { panelComponents, howItWorks, ticketStart } = require("../src/components");
const { MessageFlags } = require("discord.js");

test.after(() => {
  database.db.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("calcula taxas e respeita o limite de R$ 100", () => {
  assert.equal(calculateFee("general", 99.99), 10);
  assert.equal(calculateFee("general", 100), 10);
  assert.equal(calculateFee("general", 250), 25);
  assert.equal(calculateFee("robux", 200), 10);
  assert.equal(calculateFee("nitro", 1), 3);
  assert.throws(() => calculateFee("general", 0), RangeError);
});

test("painel é entregue como container Components V2", () => {
  const json = panelComponents().toJSON();
  assert.equal(json.type, 17);
  assert.ok(MessageFlags.IsComponentsV2);
  assert.equal(json.components.filter((component) => component.type === 1).length, 2);
  assert.equal(
    JSON.stringify(json).includes("Selecione o tipo de intermediação"),
    true,
  );
  assert.equal(JSON.stringify(json).includes("Taxas do MM"), true);
  assert.equal(JSON.stringify(json).includes("Middleman Geral"), true);
  assert.equal(JSON.stringify(json).includes("Middleman Robux"), true);
  assert.equal(JSON.stringify(json).includes("Middleman Nitro Gift"), true);
  assert.equal(
    JSON.stringify(json).includes("attachment://painel-middleman.webp"),
    true,
  );
});

test("Como funciona usa o texto exato em Components V2", () => {
  const json = howItWorks().toJSON();
  const serialized = JSON.stringify(json);
  assert.equal(json.type, 17);
  assert.equal(serialized.includes("Como funciona"), true);
  assert.equal(serialized.includes("**O que é um Middleman?**"), true);
  assert.equal(
    serialized.includes("O MM guarda o pagamento enquanto comprador e vendedor concluem a negociação."),
    true,
  );
  assert.equal(serialized.includes("1. O comprador paga o Pix no canal da negociação."), true);
  assert.equal(serialized.includes("2. Quando o bot confirma o pagamento, o vendedor faz a entrega."), true);
  assert.equal(
    serialized.includes("3. O comprador confirma o recebimento e o pagamento é liberado ao vendedor."),
    true,
  );
  assert.equal(serialized.includes("Taxas:"), false);
  assert.equal(serialized.includes("1. Selecione"), false);
});

test("abertura do ticket usa a mensagem solicitada sem botão de valor", () => {
  const transaction = {
    id: "MM123456",
    type: "general",
  };
  const json = ticketStart(transaction, "123456789012345678").toJSON();
  const serialized = JSON.stringify(json);
  assert.equal(json.type, 17);
  assert.equal(serialized.includes("Transação Middleman Geral — Adicionar Participante"), true);
  assert.equal(serialized.includes("<@123456789012345678> — sua transação foi criada."), true);
  assert.equal(serialized.includes("Produto: 🤝 Middleman Geral"), true);
  assert.equal(
    serialized.includes("A pessoa que vai receber o dinheiro (o vendedor) deve enviar h!pix <chave_pix> neste canal"),
    true,
  );
  assert.equal(serialized.includes("MM123456 · Middleman Geral · criada por <@123456789012345678>"), true);
  assert.equal(serialized.includes("Adicionar por ID"), true);
  assert.equal(serialized.includes("Buscar membro"), true);
  assert.equal(serialized.includes("Cancelar negociação"), true);
  assert.equal(serialized.includes("Informar valor"), false);
});

test("SQLite persiste os estados e limita a duas confirmações distintas", () => {
  const now = 1_800_000_000_000;
  const transaction = database.createTransaction({
    id: "TEST0001",
    guild_id: "test-guild",
    ticket_channel_id: "ticket-1",
    seller_id: "seller",
    type: "general",
    created_at: now,
  });

  assert.equal(transaction.status, "waiting_for_buyer");
  assert.equal(database.setParticipant(transaction.id, "buyer"), true);
  assert.equal(database.setPix(transaction.id, "Pix: chave", "seller", "buyer"), true);
  assert.equal(database.setPix(transaction.id, "Pix: outra", "seller", "buyer"), false);
  assert.equal(database.setAmount(transaction.id, 100, 10), true);
  assert.equal(database.confirmPayment(transaction.id, now), true);
  assert.equal(database.dueCrown(now + 49_999).length, 0);
  assert.equal(database.dueCrown(now + 50_000).length, 1);
  database.markCrownNotified(transaction.id, now + 50_000);
  assert.equal(database.addCrownConfirmation(transaction.id, "buyer", now + 50_001), true);
  assert.equal(database.addCrownConfirmation(transaction.id, "buyer", now + 50_002), false);
  assert.equal(database.crownCount(transaction.id), 1);
  assert.equal(database.addCrownConfirmation(transaction.id, "seller", now + 50_003), true);
  assert.equal(database.crownCount(transaction.id), 2);
  assert.equal(database.completeTransaction(transaction.id, now + 50_004), true);
  assert.equal(database.getById(transaction.id).status, "completed");
  assert.equal(database.pendingCompletionLogs().length, 1);
  assert.equal(database.markCompletionLogged(transaction.id, "log-message"), true);
  assert.equal(database.pendingCompletionLogs().length, 0);
});
