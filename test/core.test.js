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
const {
  panelComponents,
  howItWorks,
  ticketStart,
  staffPix,
  buyerPixReference,
  paymentConfirmed,
  crownNotice,
  completedCrownConfirmation,
} = require("../src/components");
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

test("card da staff inclui confirmação e referência do comprador não é apresentada como Pix válido", () => {
  const transaction = {
    id: "MM123456",
    type: "general",
    ticket_channel_id: "123456789012345678",
    seller_id: "111111111111111111",
    buyer_id: "222222222222222222",
    pix_sender_id: "111111111111111111",
    pix_key: "seller-pix-key",
    amount: 536,
    fee: 120,
    pix_reference: "e67a2e82-8e55-45bc-97bd-7cae8c9520c3",
  };
  const staffCard = JSON.stringify(staffPix(transaction).toJSON());
  const buyerDm = JSON.stringify(buyerPixReference(transaction).toJSON());
  assert.equal(staffCard.includes("🔍 Pix para conferência da staff"), true);
  assert.equal(staffCard.includes("Negociação: MM123456"), true);
  assert.equal(staffCard.includes("Quem abriu / vendedor:** <@111111111111111111>"), true);
  assert.equal(staffCard.includes("Quem enviou o Pix / comprador:** <@222222222222222222>"), true);
  assert.equal(staffCard.includes("Tipo:** Geral"), true);
  assert.equal(staffCard.includes("seller-pix-key"), true);
  assert.equal(staffCard.includes("R$ 536,00"), true);
  assert.equal(staffCard.includes("R$ 120,00"), true);
  assert.equal(buyerDm.includes("e67a2e82-8e55-45bc-97bd-7cae8c9520c3"), true);
  assert.equal(buyerDm.includes("não é uma chave Pix válida"), true);
});

test("confirmação usa vendedor informante, banner anexado e texto VulcanoPay em 2/2", () => {
  const transaction = {
    id: "MM123456",
    type: "general",
    ticket_channel_id: "123456789012345678",
    seller_id: "111111111111111111",
    amount_informed_by: "333333333333333333",
    buyer_id: "222222222222222222",
    amount: 536,
    fee: 120,
  };
  const payment = JSON.stringify(paymentConfirmed(transaction, "999999999999999999").toJSON());
  const crown = JSON.stringify(crownNotice(transaction, 1).toJSON());
  const completed = JSON.stringify(completedCrownConfirmation().toJSON());
  assert.equal(payment.includes("<@333333333333333333>, passe o item para <@222222222222222222>."), true);
  assert.equal(payment.includes("Valor: R$ 536,00"), true);
  assert.equal(payment.includes("Taxa Middleman: R$ 120,00"), true);
  assert.equal(payment.includes("attachment://pagamento-middleman.webp"), true);
  assert.equal(crown.includes("<@333333333333333333>"), true);
  assert.equal(completed.includes("🤝 Confirmações completas (2/2)"), true);
  assert.equal(
    completed.includes(
      "O pagamento será enviado entre 20 a 30 minutos devido a uma instabilidade temporária na VulcanoPay. O vendedor não precisa se preocupar, o repasse já está garantido e em processamento.",
    ),
    true,
  );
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
  assert.equal(database.setAmount(transaction.id, 536, 120, "seller", "random-reference"), true);
  assert.equal(database.getById(transaction.id).amount_informed_by, "seller");
  assert.equal(database.getById(transaction.id).pix_reference, "random-reference");
  assert.equal(database.setAmount(transaction.id, 1000, 450, "seller", "unused-reference"), true);
  assert.equal(database.getById(transaction.id).pix_reference, "random-reference");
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
