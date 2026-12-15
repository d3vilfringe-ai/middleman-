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
  assert.equal(calculateFee("general", 100), 50);
  assert.equal(calculateFee("general", 500), 50);
  assert.equal(calculateFee("general", 536), 120);
  assert.equal(calculateFee("general", 999.99), 120);
  assert.equal(calculateFee("general", 1000), 450);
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

test("resposta do Pix usa campos da staff e mantém a chave exata", () => {
  const transaction = {
    id: "MM123456",
    type: "robux",
    ticket_channel_id: "123456789012345678",
    pix_sender_id: "111111111111111111",
    seller_id: "111111111111111111",
    pix_key: "pix-chave+exata/123",
  };
  const json = require("../src/components").ticketPixReceived(transaction).toJSON();
  const serialized = JSON.stringify(json);
  assert.equal(json.type, 17);
  assert.equal(serialized.includes("Pix anexado — acompanhamento da staff"), true);
  assert.equal(serialized.includes("Negociação · <#123456789012345678>"), true);
  assert.equal(serialized.includes("Categoria · Middleman Robux"), true);
  assert.equal(serialized.includes("Enviado por · <@111111111111111111>"), true);
  assert.equal(serialized.includes("Responsável pela negociação · <@111111111111111111>"), true);
  assert.equal(serialized.includes("Chave/código Pix"), true);
  assert.equal(serialized.includes("pix-chave+exata/123"), true);
  assert.equal(serialized.includes("Informar valor"), true);
  assert.equal(serialized.includes("<@undefined>"), false);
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
  const exactKey = `pix-chave-${"x".repeat(350)}`;
  assert.equal(database.setPix(transaction.id, exactKey, "seller", "buyer"), true);
  assert.equal(database.getById(transaction.id).pix_key, exactKey);
  assert.equal(database.setPix(transaction.id, "Pix: outra", "seller", "buyer"), false);
  assert.equal(database.setAmount(transaction.id, 536, 120, "seller"), true);
  assert.equal(database.getById(transaction.id).amount_informed_by, "seller");
  assert.equal(database.setAmount(transaction.id, 1000, 450, "seller"), true);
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
