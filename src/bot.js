const fs = require("node:fs");
const crypto = require("node:crypto");
const { createCanvas, loadImage } = require("canvas");
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");
const config = require("./config");
const db = require("./database");
const { TYPES, calculateFee, money } = require("./pricing");
const ui = require("./components");

const PREFIX = config.prefix;
const MAX_PIX_LENGTH = 300;
let processingCompletionLogs = false;

function isStaff(member) {
  return Boolean(
    member &&
      (member.permissions.has(PermissionFlagsBits.Administrator) ||
        member.permissions.has(PermissionFlagsBits.ManageGuild) ||
        (config.staffRoleId && member.roles.cache.has(config.staffRoleId))),
  );
}

function v2Message(container, options = {}) {
  return {
    flags: ui.V2,
    components: [container],
    allowedMentions: { parse: [], ...(options.allowedMentions || {}) },
    ...options,
  };
}

function privateMessage(interaction, container) {
  return interaction.reply({
    flags: ui.EPHEMERAL_V2,
    components: [container],
    allowedMentions: { parse: [] },
  });
}

function editPrivateMessage(interaction, container) {
  return interaction.editReply({
    components: [container],
    allowedMentions: { parse: [] },
  });
}

function addButton(container, customId, label, style = ButtonStyle.Primary) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(customId)
      .setLabel(label)
      .setStyle(style),
  );
  container.addActionRowComponents(row);
  return container;
}

function inputModal(customId, title, inputId, label, placeholder, options = {}) {
  const input = new TextInputBuilder()
    .setCustomId(inputId)
    .setLabel(label)
    .setStyle(options.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setRequired(options.required ?? true)
    .setMinLength(options.minLength ?? 1)
    .setMaxLength(options.maxLength ?? 100);
  if (placeholder) input.setPlaceholder(placeholder);

  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addComponents(new ActionRowBuilder().addComponents(input));
}

function parseAmount(value) {
  const normalized = value.trim().replace(/\s/g, "").replace(/^R\$\s*/i, "");
  const amount = Number(
    normalized.includes(",")
      ? normalized.replace(/\./g, "").replace(",", ".")
      : normalized,
  );
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000) {
    throw new RangeError("Informe um valor válido, maior que zero e menor que R$ 1 bilhão.");
  }
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function plainPixKey(value) {
  return value
    .replace(/[\r\n]/g, " ")
    .replace(/[`<>]/g, "")
    .replace(/@/g, "@\u200b")
    .trim()
    .slice(0, MAX_PIX_LENGTH);
}

async function replyToMessage(message, container, options = {}) {
  return message.reply(
    v2Message(container, {
      allowedMentions: { repliedUser: false },
      ...options,
    }),
  );
}

async function deleteCommandMessage(message) {
  try {
    await message.delete();
  } catch (error) {
    console.error(`Não foi possível apagar a mensagem ${message.id}:`, error.message);
  }
}

async function loadPanelBanner() {
  let source;

  try {
    const response = await fetch(config.panelBannerUrl, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    source = Buffer.from(await response.arrayBuffer());
    if (!source.length) throw new Error("A imagem está vazia.");
  } catch (error) {
    console.error("Não foi possível carregar a imagem do painel; usando fallback seguro:", error.message);
  }

  if (source) {
    try {
      await loadImage(source);
      return source;
    } catch (error) {
      console.error("A imagem do painel não é compatível; usando fallback seguro:", error.message);
    }
  }

  const canvas = createCanvas(1200, 630);
  const context = canvas.getContext("2d");
  const gradient = context.createLinearGradient(0, 0, 1200, 630);
  gradient.addColorStop(0, "#111827");
  gradient.addColorStop(1, "#17304b");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 1200, 630);
  context.fillStyle = "#ffffff";
  context.font = "bold 64px sans-serif";
  context.fillText("Solicitar Middleman", 70, 280);
  context.font = "34px sans-serif";
  context.fillText("Trustly MM", 70, 350);
  return canvas.toBuffer("image/png");
}

async function fetchTransactionChannel(client, transaction) {
  const channel = await client.channels.fetch(transaction.ticket_channel_id);
  return channel?.isTextBased() ? channel : null;
}

async function updateStaffMessage(client, transaction) {
  if (!transaction.staff_message_id) return;
  const channel = await client.channels.fetch(config.staffChannelId);
  if (!channel?.isTextBased()) throw new Error("O canal de conferência da staff não existe.");
  const message = await channel.messages.fetch(transaction.staff_message_id);
  const panel = ui.staffPix(transaction);
  if (transaction.amount != null && transaction.status === "awaiting_payment") {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`staff_confirm:${transaction.id}`)
        .setLabel("Confirmar pagamento")
        .setStyle(ButtonStyle.Success),
    );
    panel.addActionRowComponents(row);
  }
  await message.edit(v2Message(panel));
}

async function createTicket(interaction, type) {
  const guild = interaction.guild;
  if (!guild || guild.id !== config.guildId) {
    return privateMessage(interaction, ui.container("🚫 Erro", "Este painel não pertence a este servidor."));
  }
  await interaction.deferReply({ flags: ui.EPHEMERAL_V2 });

  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    {
      id: interaction.user.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
      ],
    },
    {
      id: interaction.client.user.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.AttachFiles,
      ],
    },
  ];

  const staffRoles = guild.roles.cache.filter(
    (role) =>
      role.id === config.staffRoleId ||
      role.permissions.has(PermissionFlagsBits.Administrator) ||
      role.permissions.has(PermissionFlagsBits.ManageGuild),
  );
  for (const role of staffRoles.values()) {
    if (role.id !== guild.roles.everyone.id) {
      overwrites.push({
        id: role.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
        ],
      });
    }
  }

  const channel = await guild.channels.create({
    name: `mm-${interaction.user.username.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 40)}`,
    type: ChannelType.GuildText,
    parent: config.ticketCategoryId || undefined,
    permissionOverwrites: overwrites,
    reason: `Middleman ${type} aberto por ${interaction.user.id}`,
  });
  const transaction = db.createTransaction({
    id: crypto.randomBytes(4).toString("hex").toUpperCase(),
    guild_id: guild.id,
    ticket_channel_id: channel.id,
    seller_id: interaction.user.id,
    type,
    created_at: Date.now(),
  });

  await channel.send(
    v2Message(ui.ticketStart(transaction, interaction.user.id), {
      allowedMentions: { users: [interaction.user.id] },
    }),
  );
  return interaction.editReply({
    components: [ui.container("🏛️ Ticket aberto", `Sua negociação está em <#${channel.id}>.`, 0x2ecc71)],
    allowedMentions: { parse: [] },
  });
}

async function addMemberToTicket(interaction, userId) {
  const transaction = db.getByChannel(interaction.channelId);
  if (!transaction) throw new Error("Este canal não é um ticket ativo.");
  if (interaction.user.id !== transaction.seller_id && !isStaff(interaction.member)) {
    throw new Error("Somente quem abriu o ticket ou a staff pode adicionar participantes.");
  }
  const member = await interaction.guild.members.fetch(userId).catch(() => null);
  if (!member) throw new Error("Não encontrei esse membro neste servidor.");
  if (member.user.bot) throw new Error("Não é possível adicionar bots à negociação.");
  if (member.id === transaction.seller_id) throw new Error("Essa pessoa já abriu o ticket.");
  await interaction.channel.permissionOverwrites.edit(member.id, {
    ViewChannel: true,
    SendMessages: true,
    ReadMessageHistory: true,
    AttachFiles: true,
  });
  return member;
}

async function loadBannerBuffer(client) {
  let source;
  if (fs.existsSync(config.bannerPath)) {
    source = fs.readFileSync(config.bannerPath);
  } else {
    let imageUrl;
    try {
      const referenceChannel = await client.channels.fetch(config.bannerReferenceChannelId);
      if (!referenceChannel?.isTextBased()) throw new Error("Canal da referência indisponível.");
      const referenceMessage = await referenceChannel.messages.fetch(config.bannerReferenceMessageId);
      const attachment = referenceMessage.attachments.find((item) =>
        item.contentType?.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(item.name),
      );
      imageUrl = attachment?.url;
      if (!imageUrl) throw new Error("A mensagem de referência não contém imagem.");
    } catch (error) {
      console.error("Não foi possível ler a imagem da mensagem de referência:", error.message);
    }

    try {
      const response = await fetch(imageUrl || config.bannerUrl, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      source = Buffer.from(await response.arrayBuffer());
      if (!source.length) throw new Error("A imagem baixada está vazia.");
    } catch (error) {
      console.error("Não foi possível carregar o banner de referência; usando arte de fallback:", error.message);
      const canvas = createCanvas(1200, 630);
      const context = canvas.getContext("2d");
      const gradient = context.createLinearGradient(0, 0, 1200, 630);
      gradient.addColorStop(0, "#111827");
      gradient.addColorStop(1, "#17304b");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 1200, 630);
      context.fillStyle = "#ffffff";
      context.font = "bold 64px sans-serif";
      context.fillText("Trustly MM", 70, 180);
      context.font = "34px sans-serif";
      context.fillText("Middleman para negociações de RP", 70, 250);
      return canvas.toBuffer("image/png");
    }
  }

  try {
    const image = await loadImage(source);
    const canvas = createCanvas(image.width, image.height);
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toBuffer("image/png");
  } catch (error) {
    throw new Error(`O banner de referência não é uma imagem compatível: ${error.message}`);
  }
}

async function createCompletionCard(transaction, bannerBuffer) {
  const canvas = createCanvas(1200, 630);
  const context = canvas.getContext("2d");
  const gradient = context.createLinearGradient(0, 0, 1200, 630);
  gradient.addColorStop(0, "#111827");
  gradient.addColorStop(1, "#17304b");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 1200, 630);

  const banner = await loadImage(bannerBuffer);
  const scale = Math.max(1200 / banner.width, 630 / banner.height);
  const width = banner.width * scale;
  const height = banner.height * scale;
  context.globalAlpha = 0.18;
  context.drawImage(banner, (1200 - width) / 2, (630 - height) / 2, width, height);
  context.globalAlpha = 1;

  context.fillStyle = "#ffffff";
  context.font = "bold 48px sans-serif";
  context.fillText("Transação via MM concluída", 70, 100);
  context.font = "30px sans-serif";
  context.fillStyle = "#cbd5e1";
  context.fillText(`Valor: ${money(transaction.amount)}`, 70, 190);
  context.fillText(`Taxa MM: ${money(transaction.fee)}`, 70, 245);
  context.fillText(`Tipo: ${TYPES[transaction.type].label}`, 70, 300);
  context.fillText(`Comprador: ${transaction.buyer_id}`, 70, 385);
  context.fillText(`Vendedor: ${transaction.seller_id}`, 70, 440);
  context.fillText(
    `Concluída: ${new Date(transaction.completed_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`,
    70,
    515,
  );
  context.font = "bold 22px sans-serif";
  context.fillStyle = "#93c5fd";
  context.fillText(`ID ${transaction.id} · Trustly MM`, 70, 580);
  return canvas.toBuffer("image/png");
}

async function processCompletionLogs(client) {
  if (processingCompletionLogs) return;
  processingCompletionLogs = true;
  try {
    for (const completed of db.pendingCompletionLogs()) {
      try {
        const logChannel = await client.channels.fetch(config.transactionLogChannelId);
        if (!logChannel?.isTextBased()) throw new Error("O canal de logs de transações não existe.");
        const banner = await loadBannerBuffer(client);
        const card = await createCompletionCard(completed, banner);
        const panel = ui.container(
          "🤝 Transação via MM concluída. (Automático)",
          [
            `**ID:** \`${completed.id}\``,
            `**Tipo:** ${TYPES[completed.type].label}`,
            `**Valor:** ${money(completed.amount)}`,
            `**Taxa Middleman:** ${money(completed.fee)}`,
            `**Comprador:** <@${completed.buyer_id}>`,
            `**Vendedor:** <@${completed.seller_id}>`,
            `**Data:** <t:${Math.floor(completed.completed_at / 1000)}:F>`,
          ].join("\n"),
          0x2ecc71,
        );
        panel.addMediaGalleryComponents(
          new MediaGalleryBuilder().addItems(
            new MediaGalleryItemBuilder().setURL("attachment://completion.png"),
          ),
        );
        const logMessage = await logChannel.send(
          v2Message(panel, {
            files: [new AttachmentBuilder(card, { name: "completion.png" })],
            allowedMentions: { parse: [] },
          }),
        );
        db.markCompletionLogged(completed.id, logMessage.id);
        const ticket = await fetchTransactionChannel(client, completed);
        if (ticket) {
          await ticket.send(
            v2Message(
              ui.container(
                "🤝 Negociação concluída",
                "As duas confirmações foram registradas. A transação foi concluída e enviada aos logs.",
                0x2ecc71,
              ),
            ),
          );
        }
      } catch (error) {
        console.error(`Não foi possível registrar a conclusão ${completed.id}; tentarei novamente:`, error);
      }
    }
  } finally {
    processingCompletionLogs = false;
  }
}

async function completeTransaction(client, transaction) {
  const completed = db.completeTransaction(transaction.id, Date.now());
  if (!completed && db.getById(transaction.id)?.status !== "completed") return;
  await processCompletionLogs(client);
}

async function confirmPayment(client, transaction) {
  if (!db.confirmPayment(transaction.id, Date.now())) {
    throw new Error("A negociação não está aguardando confirmação de pagamento.");
  }
  const confirmed = db.getById(transaction.id);
  const ticket = await fetchTransactionChannel(client, confirmed);
  if (!ticket) throw new Error("O canal do ticket não foi encontrado.");

  const banner = await loadBannerBuffer(client);
  const files = [new AttachmentBuilder(banner, { name: "middleman.png" })];
  const panel = ui.paymentConfirmed(confirmed, client.user.id, true);
  await ticket.send(
    v2Message(panel, {
      files,
      allowedMentions: { users: [client.user.id, confirmed.buyer_id, confirmed.seller_id] },
    }),
  );
  return confirmed;
}

async function processDueCrown(client) {
  for (const transaction of db.dueCrown(Date.now())) {
    const ticket = await fetchTransactionChannel(client, transaction);
    if (!ticket) {
      console.error(`Ticket ${transaction.id} indisponível ao liberar confirmação da coroa.`);
      continue;
    }
    await ticket.send(
      v2Message(ui.crownNotice(transaction, db.crownCount(transaction.id)), {
        allowedMentions: { users: [transaction.buyer_id, transaction.seller_id] },
      }),
    );
    db.markCrownNotified(transaction.id, Date.now());
  }
}

async function handlePrefixMessage(client, message) {
  if (message.author.bot || !message.guild || !message.content.startsWith(PREFIX)) return;
  const [commandRaw] = message.content.slice(PREFIX.length).trim().split(/\s+/);
  const command = commandRaw?.toLowerCase();
  if (!command) return;

  if (command === "painel") {
    if (!isStaff(message.member)) {
      return replyToMessage(message, ui.container("🚫 Sem permissão", "Este comando é exclusivo da staff."));
    }
    await deleteCommandMessage(message);
    const panelBanner = await loadPanelBanner();
    await message.channel.send(
      v2Message(ui.panelComponents(), {
        files: [new AttachmentBuilder(panelBanner, { name: "painel-middleman.webp" })],
        allowedMentions: { parse: [] },
      }),
    );
    return;
  }

  if (command === "pix") {
    const transaction = db.getByChannel(message.channelId);
    if (!transaction || transaction.status !== "waiting_for_buyer") {
      return replyToMessage(message, ui.container("🚫 Negociação inválida", "Este ticket não está aguardando o Pix."));
    }
    let pixValue = message.content.slice(PREFIX.length + commandRaw.length).trim();
    if (!/^pix(?:\s*[:=-]|\s+)/i.test(pixValue)) {
      return replyToMessage(
        message,
        ui.container("🚫 Formato inválido", "Use `h!pix Pix: <chave_ou_codigo>` com a palavra Pix antes da chave."),
      );
    }
    pixValue = plainPixKey(pixValue);
    if (pixValue.length < 5) {
      return replyToMessage(message, ui.container("🚫 Pix inválido", "Informe uma chave/código Pix válido."));
    }
    if (message.author.id === transaction.seller_id) {
      return replyToMessage(message, ui.container("🚫 Participante inválido", "Quem abriu o ticket é o vendedor. O comprador deve enviar o Pix."));
    }
    const member = message.member;
    const hasTicketAccess = message.channel.permissionOverwrites.cache.has(message.author.id);
    if (!member || (!hasTicketAccess && !isStaff(member))) {
      return replyToMessage(message, ui.container("🚫 Sem acesso", "Somente alguém adicionado ao ticket pode enviar o Pix."));
    }
    if (!db.setPix(transaction.id, pixValue, message.author.id)) {
      return replyToMessage(message, ui.container("🚫 Pix já registrado", "Esta negociação já recebeu um Pix."));
    }
    await deleteCommandMessage(message);
    const updated = db.getById(transaction.id);
    await message.channel.send(
      v2Message(ui.ticketPixReceived(updated), {
        allowedMentions: { users: [updated.buyer_id, updated.seller_id] },
      }),
    );

    const staffChannel = await client.channels.fetch(config.staffChannelId);
    if (!staffChannel?.isTextBased()) throw new Error("O canal de conferência da staff não existe.");
    const staffPanel = ui.staffPix(updated);
    const staffMessage = await staffChannel.send(
      v2Message(staffPanel, { allowedMentions: { parse: [] } }),
    );
    db.setStaffMessage(updated.id, staffMessage.id);
    return;
  }

  if (command === "confirmar") {
    if (message.channelId !== config.staffChannelId || !isStaff(message.member)) {
      return replyToMessage(message, ui.container("🚫 Sem permissão", "Use `h!confirmar` no canal de conferência da staff."));
    }
    let transaction = message.reference?.messageId
      ? db.getByStaffMessage(message.reference.messageId)
      : undefined;
    if (!transaction) {
      const pending = db.latestPending();
      if (pending.length === 1) transaction = pending[0];
    }
    if (!transaction) {
      return replyToMessage(
        message,
        ui.container(
          "🚫 Negociação não identificada",
          "Responda à mensagem da negociação neste canal com `h!confirmar`.",
        ),
      );
    }
    try {
      await confirmPayment(client, transaction);
      await replyToMessage(
        message,
        ui.container("🤝 Pagamento confirmado", `A confirmação foi enviada ao ticket \`${transaction.id}\`.`),
      );
    } catch (error) {
      await replyToMessage(message, ui.container("🚫 Não foi possível confirmar", error.message));
    }
    return;
  }
}

async function handleComponent(interaction) {
  const id = interaction.customId;
  if (id === "panel_select_type") {
    const type = interaction.values[0];
    if (!TYPES[type]) return privateMessage(interaction, ui.container("🚫 Opção inválida", "Escolha um tipo válido."));
    return createTicket(interaction, type);
  }

  if (id === "panel_simulate") {
    return interaction.showModal(
      new ModalBuilder()
        .setCustomId("modal_simulate")
        .setTitle("Simular taxa")
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId("simulation_type")
              .setLabel("Tipo: geral, robux ou nitro")
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMaxLength(12),
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId("simulation_amount")
              .setLabel("Valor em reais")
              .setPlaceholder("Ex.: 150,00")
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMaxLength(20),
          ),
        ),
    );
  }

  if (id === "panel_how") {
    return privateMessage(
      interaction,
      ui.container(
        "🪪 Como funciona",
        [
          "1. Selecione o tipo de negociação no painel.",
          "2. Adicione a outra pessoa ao ticket.",
          "3. O comprador envia `h!pix Pix: <chave_ou_codigo>`.",
          "4. Quem abriu o ticket informa o valor; a staff confere e confirma o pagamento.",
          "5. Após 50 segundos, comprador e vendedor confirmam a entrega da coroa.",
          "6. Com duas confirmações, o bot conclui e registra a transação.",
          "",
          "Taxas: Geral R$ 10 abaixo de R$ 100 ou 10% a partir de R$ 100; Robux 5%; Nitro Gift R$ 3.",
        ].join("\n"),
      ),
    );
  }

  if (id === "ticket_add_id") {
    return interaction.showModal(
      inputModal("modal_add_id", "Adicionar participante", "member_id", "ID do usuário", "Ex.: 123456789012345678", { maxLength: 25 }),
    );
  }
  if (id === "ticket_search") {
    return interaction.showModal(
      inputModal("modal_search_member", "Buscar membro", "member_query", "Nome ou usuário", "Digite parte do nome", { minLength: 2, maxLength: 64 }),
    );
  }
  if (id === "ticket_set_amount") {
    return interaction.showModal(
      inputModal("modal_set_amount", "Informar valor", "transaction_amount", "Valor total em reais", "Ex.: 150,00", { maxLength: 20 }),
    );
  }
  if (id === "ticket_cancel") {
    const transaction = db.getByChannel(interaction.channelId);
    if (!transaction) throw new Error("Este canal não é um ticket ativo.");
    if (interaction.user.id !== transaction.seller_id && !isStaff(interaction.member)) {
      throw new Error("Somente quem abriu o ticket ou a staff pode cancelar.");
    }
    if (!db.cancelTransaction(transaction.id)) {
      throw new Error("Esta negociação já foi concluída ou cancelada.");
    }
    await privateMessage(interaction, ui.container("🚫 Negociação cancelada", "O ticket foi marcado como cancelado."));
    return interaction.channel.send(
      v2Message(ui.container("🚫 Negociação cancelada", `O ticket foi cancelado por <@${interaction.user.id}>.`), {
        allowedMentions: { users: [interaction.user.id] },
      }),
    );
  }
  if (id === "ticket_confirm_crown") {
    const transaction = db.getByChannel(interaction.channelId);
    if (!transaction || transaction.status !== "payment_confirmed" || !transaction.crown_notified_at) {
      throw new Error("A confirmação da coroa ainda não está liberada.");
    }
    if (![transaction.buyer_id, transaction.seller_id].includes(interaction.user.id)) {
      throw new Error("Somente o comprador e o vendedor podem confirmar.");
    }
    if (!db.addCrownConfirmation(transaction.id, interaction.user.id, Date.now())) {
      throw new Error("Sua confirmação já foi registrada.");
    }
    const count = db.crownCount(transaction.id);
    await interaction.deferUpdate();
    if (count === 2) {
      await interaction.message.edit(
        v2Message(ui.container("🤝 Confirmações completas (2/2)", "A negociação foi concluída e enviada aos logs.", 0x2ecc71)),
      );
      await interaction.followUp({
        flags: ui.EPHEMERAL_V2,
        components: [ui.container("🤝 Confirmação registrada", "Progresso: **(2/2)**.")],
        allowedMentions: { parse: [] },
      });
      await completeTransaction(interaction.client, transaction);
    } else {
      await interaction.message.edit(
        v2Message(ui.crownNotice(transaction, count), {
          allowedMentions: { users: [transaction.buyer_id, transaction.seller_id] },
        }),
      );
      await interaction.followUp({
        flags: ui.EPHEMERAL_V2,
        components: [ui.container("🤝 Confirmação registrada", `Progresso: **(${count}/2)**.`)],
        allowedMentions: { parse: [] },
      });
    }
    return;
  }

  if (id.startsWith("staff_confirm:")) {
    if (interaction.channelId !== config.staffChannelId || !isStaff(interaction.member)) {
      throw new Error("Somente a staff pode confirmar no canal de conferência.");
    }
    const transaction = db.getById(id.slice("staff_confirm:".length));
    if (!transaction) throw new Error("Negociação não encontrada.");
    await interaction.deferReply({ flags: ui.EPHEMERAL_V2 });
    const confirmed = await confirmPayment(interaction.client, transaction);
    return editPrivateMessage(interaction, ui.container("🤝 Pagamento confirmado", `Ticket \`${confirmed.id}\` atualizado.`));
  }

  if (id === "search_member_result") {
    await interaction.deferReply({ flags: ui.EPHEMERAL_V2 });
    const member = await addMemberToTicket(interaction, interaction.values[0]);
    return editPrivateMessage(
      interaction,
      ui.container("🤝 Participante adicionado", `<@${member.id}> já pode acessar o ticket.`),
    );
  }
}

async function handleModal(interaction) {
  if (interaction.customId === "modal_simulate") {
    const typeInput = interaction.fields.getTextInputValue("simulation_type").trim().toLowerCase();
    const aliases = { geral: "general", general: "general", robux: "robux", nitro: "nitro", "nitro gift": "nitro" };
    const type = aliases[typeInput];
    if (!type) return privateMessage(interaction, ui.container("🚫 Tipo inválido", "Use geral, robux ou nitro."));
    try {
      const amount = parseAmount(interaction.fields.getTextInputValue("simulation_amount"));
      return privateMessage(interaction, ui.simulationResult(type, amount));
    } catch (error) {
      return privateMessage(interaction, ui.container("🚫 Valor inválido", error.message));
    }
  }

  if (interaction.customId === "modal_add_id") {
    const userId = interaction.fields.getTextInputValue("member_id").replace(/[<@!>]/g, "").trim();
    if (!/^\d{17,20}$/.test(userId)) {
      return privateMessage(interaction, ui.container("🚫 ID inválido", "Informe o ID numérico do usuário."));
    }
    await interaction.deferReply({ flags: ui.EPHEMERAL_V2 });
    const member = await addMemberToTicket(interaction, userId);
    return editPrivateMessage(interaction, ui.container("🤝 Participante adicionado", `<@${member.id}> já pode acessar o ticket.`));
  }

  if (interaction.customId === "modal_search_member") {
    const query = interaction.fields.getTextInputValue("member_query").trim();
    await interaction.deferReply({ flags: ui.EPHEMERAL_V2 });
    const matches = await interaction.guild.members.search({ query, limit: 25 });
    const options = matches
      .filter((member) => !member.user.bot)
      .map((member) => ({
        label: (member.displayName || member.user.username).slice(0, 100),
        description: `@${member.user.username}`.slice(0, 100),
        value: member.id,
      }));
    if (!options.length) {
      return editPrivateMessage(interaction, ui.container("🔍 Nenhum membro encontrado", "Tente buscar por outro nome ou usuário."));
    }
    const panel = ui.container("🔍 Selecione o membro", "Escolha a pessoa que será adicionada ao ticket.");
    panel.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId("search_member_result")
          .setPlaceholder("Selecionar membro")
          .addOptions(options),
      ),
    );
    return editPrivateMessage(interaction, panel);
  }

  if (interaction.customId === "modal_set_amount") {
    const transaction = db.getByChannel(interaction.channelId);
    if (!transaction || transaction.status !== "awaiting_amount") {
      return privateMessage(interaction, ui.container("🚫 Ação indisponível", "Este ticket não está aguardando o valor."));
    }
    if (interaction.user.id !== transaction.seller_id) {
      return privateMessage(interaction, ui.container("🚫 Sem permissão", "Somente quem abriu o ticket pode informar o valor."));
    }
    let amount;
    try {
      amount = parseAmount(interaction.fields.getTextInputValue("transaction_amount"));
    } catch (error) {
      return privateMessage(interaction, ui.container("🚫 Valor inválido", error.message));
    }
    const fee = calculateFee(transaction.type, amount);
    if (!db.setAmount(transaction.id, amount, fee)) {
      return privateMessage(interaction, ui.container("🚫 Valor não salvo", "O valor já foi registrado ou o estado do ticket mudou."));
    }
    const updated = db.getById(transaction.id);
    await privateMessage(
      interaction,
      ui.container(
        "🤝 Valor registrado",
        `**Valor:** ${money(amount)}\n**Taxa:** ${money(fee)}\n\nA equipe pode conferir e enviar \`h!confirmar\` no canal de staff.`,
      ),
    );
    await interaction.channel.send(
      v2Message(
        addButton(
          ui.container(
            "🤝 Valor da negociação registrado",
            `Quem abriu o ticket informou **${money(amount)}**. Taxa Middleman: **${money(fee)}**.`,
          ),
          "ticket_set_amount",
          "Alterar valor",
          ButtonStyle.Secondary,
        ),
      ),
    );
    await updateStaffMessage(interaction.client, updated);
    return;
  }
}

function install(client) {
  client.on("messageCreate", (message) => {
    handlePrefixMessage(client, message).catch((error) => {
      console.error("Erro ao processar comando:", error);
    });
  });

  client.on("interactionCreate", async (interaction) => {
    try {
      if (interaction.isButton() || interaction.isStringSelectMenu()) {
        await handleComponent(interaction);
      } else if (interaction.isModalSubmit()) {
        await handleModal(interaction);
      }
    } catch (error) {
      console.error("Erro em interação:", error);
      const panel = ui.container("🚫 Não foi possível concluir", error.message || "Ocorreu um erro inesperado.");
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({
          flags: ui.EPHEMERAL_V2,
          components: [panel],
          allowedMentions: { parse: [] },
        }).catch(console.error);
      } else if (interaction.isRepliable()) {
        await privateMessage(interaction, panel).catch(console.error);
      }
    }
  });

  client.once("ready", () => {
    console.log(`Conectado como ${client.user.tag}. Prefixo: ${PREFIX}`);
    processDueCrown(client).catch(console.error);
    processCompletionLogs(client).catch(console.error);
    setInterval(() => {
      processDueCrown(client).catch(console.error);
      processCompletionLogs(client).catch(console.error);
    }, 5_000);
  });
}

module.exports = { install };
