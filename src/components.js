const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
} = require("discord.js");
const { TYPES, calculateFee, money } = require("./pricing");

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL_V2 = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;

function text(content) {
  return new TextDisplayBuilder().setContent(content);
}

function container(title, body, color = 0x5865f2) {
  const builder = new ContainerBuilder().setAccentColor(color);
  if (title) builder.addTextDisplayComponents(text(`## ${title}`));
  if (body) builder.addTextDisplayComponents(text(body));
  return builder;
}

function row(...components) {
  return new ActionRowBuilder().addComponents(...components);
}

function button(customId, label, style = ButtonStyle.Secondary, emoji) {
  const builder = new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);
  if (emoji) builder.setEmoji(emoji);
  return builder;
}

function panelComponents() {
  const panel = container(
    "Solicitar Middleman",
    [
      "Escolha o tipo de negociação para abrir um canal privado.",
      "",
      "**Taxas do MM**",
      "🤝 **Middleman Geral** · R$ 10,00 abaixo de R$ 100,00; R$ 50,00 de R$ 100,00 a R$ 500,00; R$ 120,00 acima de R$ 500,00 e abaixo de R$ 1.000,00; R$ 450,00 a partir de R$ 1.000,00",
      "🏛️ **Middleman Robux** · 5%",
      "🎁 **Middleman Nitro Gift** · R$ 3,00 fixo",
      "",
      "Use as opções abaixo para simular uma taxa ou entender o processo.",
    ].join("\n"),
  );
  panel.addMediaGalleryComponents(
    new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL("attachment://painel-middleman.webp"),
    ),
  );
  panel.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
  panel.addActionRowComponents(
    row(
      new StringSelectMenuBuilder()
        .setCustomId("panel_select_type")
        .setPlaceholder("Selecione o tipo de intermediação")
        .addOptions(
          ...Object.entries(TYPES).map(([value, item]) => ({
            label: item.label,
            value,
            emoji: item.emoji,
            description: `Abrir ticket para ${item.label}`,
          })),
        ),
    ),
  );
  panel.addActionRowComponents(
    row(
      button("panel_simulate", "Simular valor", ButtonStyle.Primary, "🔍"),
      button("panel_how", "Como funciona", ButtonStyle.Secondary, "🪪"),
    ),
  );
  return panel;
}

function ticketStart(transaction, sellerId) {
  const item = TYPES[transaction.type];
  const modalityName = item.label;
  const panel = container(
    `Transação ${modalityName} — Adicionar Participante`,
    [
      `<@${sellerId}> — sua transação foi criada.`,
      `Produto: ${item.emoji} ${modalityName}`,
      "",
      "Para iniciar, adicione o outro participante da negociação.",
      "",
      "A pessoa que vai receber o dinheiro (o vendedor) deve enviar h!pix <chave_pix> neste canal para configurar a chave Pix por onde o pagamento será enviado.",
      "",
      "**Adicionar por ID** · insira o ID numérico do Discord",
      "**Selecionar Membro** · pesquise por nome ou apelido",
      "",
      `${transaction.id} · ${modalityName} · criada por <@${sellerId}>`,
    ].join("\n"),
    0x5865f2,
  );
  panel.addActionRowComponents(
    row(
      button("ticket_add_id", "Adicionar por ID", ButtonStyle.Primary, "🪪"),
      button("ticket_search", "Buscar membro", ButtonStyle.Secondary, "🔍"),
      button("ticket_cancel", "Cancelar negociação", ButtonStyle.Danger, "🚫"),
    ),
  );
  return panel;
}

function ticketPixReceived(transaction) {
  const modality = TYPES[transaction.type].label;
  const panel = container(
    "Pix anexado — acompanhamento da staff",
    [
      `Negociação · <#${transaction.ticket_channel_id}>`,
      `Categoria · ${modality}`,
      `Enviado por · <@${transaction.pix_sender_id || transaction.seller_id}>`,
      `Responsável pela negociação · <@${transaction.seller_id || transaction.pix_sender_id}>`,
    ].join("\n"),
    0x5865f2,
  );
  panel.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
  panel.addTextDisplayComponents(
    text(
      [
        "**Chave/código Pix**",
        transaction.pix_key,
      ].join("\n"),
    ),
  );
  panel.addActionRowComponents(
    row(button("ticket_set_amount", "Informar valor", ButtonStyle.Primary, "🔍")),
  );
  return panel;
}

function staffPix(transaction) {
  const panel = container(
    "🔍 Pix para conferência da staff",
    [
      `Negociação: ${transaction.id}`,
      `**Ticket:** <#${transaction.ticket_channel_id}>`,
      `**Quem abriu / vendedor:** <@${transaction.seller_id}>`,
      `**Quem enviou o Pix / comprador:** <@${transaction.buyer_id}>`,
      `**Tipo:** ${TYPES[transaction.type].shortLabel}`,
      `**Chave/código Pix:**\n${transaction.pix_key}`,
      `**Valor:** ${transaction.amount == null ? "aguardando quem abriu o ticket" : money(transaction.amount)}`,
      `**Taxa:** ${transaction.fee == null ? "aguardando valor" : money(transaction.fee)}`,
      "",
      "Após o valor ser informado, responda a esta mensagem com h!confirmar ou use o botão que aparecerá.",
    ].join("\n"),
    0xf1c40f,
  );
  return panel;
}

function buyerPixReference(transaction) {
  return container(
    "Referência da negociação",
    [
      `**Negociação:** ${transaction.id}`,
      `**Tipo:** ${TYPES[transaction.type].shortLabel}`,
      `**Vendedor:** <@${transaction.seller_id}>`,
      `**Valor:** ${money(transaction.amount)}`,
      `**Taxa Middleman:** ${money(transaction.fee)}`,
      `**Código de referência:** \`${transaction.pix_reference}\``,
      "",
      "Este código é apenas uma referência aleatória da negociação; não é uma chave Pix válida e não deve ser usado para realizar pagamento.",
    ].join("\n"),
  );
}

function paymentConfirmed(transaction, botId, includeBanner = true) {
  const vendorId = transaction.amount_informed_by || transaction.seller_id;
  const panel = container(
    "🤝 Pagamento confirmado",
    [
      `Pagamento confirmado pela equipe. <@${botId}> confirma o pagamento. <@${vendorId}>, passe o item para <@${transaction.buyer_id}>.`,
      `Valor: ${money(transaction.amount)}`,
      `Taxa Middleman: ${money(transaction.fee)}`,
      "",
      "A confirmação da coroa será liberada em 50 segundos.",
      "",
      "**Trustly MM**",
    ].join("\n"),
    0x2ecc71,
  );
  if (includeBanner) {
    panel.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL("attachment://pagamento-middleman.webp"),
      ),
    );
  }
  return panel;
}

function crownNotice(transaction, count) {
  const vendorId = transaction.amount_informed_by || transaction.seller_id;
  const panel = container(
    "🤝 Confirmação da coroa liberada",
    [
      `Comprador: <@${transaction.buyer_id}>`,
      `Vendedor: <@${vendorId}>`,
      `Confirmações: **(${count}/2)**`,
      "Cada participante deve confirmar que recebeu/passou a coroa.",
    ].join("\n"),
    0x2ecc71,
  );
  panel.addActionRowComponents(
    row(button("ticket_confirm_crown", `Confirmar coroa (${count}/2)`, ButtonStyle.Success, "🤝")),
  );
  return panel;
}

function completedCrownConfirmation() {
  return container(
    "🤝 Confirmações completas (2/2)",
    "O pagamento será enviado entre 20 a 30 minutos devido a uma instabilidade temporária na VulcanoPay. O vendedor não precisa se preocupar, o repasse já está garantido e em processamento.",
    0x2ecc71,
  );
}

function simulationResult(type, amount) {
  const fee = calculateFee(type, amount);
  return container(
    "🔍 Simulação de taxa",
    [
      `**Tipo:** ${TYPES[type].label}`,
      `**Valor informado:** ${money(amount)}`,
      `**Taxa Middleman:** ${money(fee)}`,
      `**Total estimado:** ${money(amount + fee)}`,
      "",
      "A taxa é uma estimativa conforme as regras exibidas no painel.",
    ].join("\n"),
  );
}

function howItWorks() {
  return container(
    "Como funciona",
    [
      "**O que é um Middleman?**",
      "O MM guarda o pagamento enquanto comprador e vendedor concluem a negociação.",
      "",
      "1. O comprador paga o Pix no canal da negociação.",
      "2. Quando o bot confirma o pagamento, o vendedor faz a entrega.",
      "3. O comprador confirma o recebimento e o pagamento é liberado ao vendedor.",
    ].join("\n"),
  );
}

module.exports = {
  V2,
  EPHEMERAL_V2,
  container,
  text,
  row,
  button,
  panelComponents,
  ticketStart,
  ticketPixReceived,
  staffPix,
  buyerPixReference,
  paymentConfirmed,
  crownNotice,
  completedCrownConfirmation,
  simulationResult,
  howItWorks,
};
