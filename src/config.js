require("dotenv").config();

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Configure ${name} no arquivo .env.`);
  return value;
}

module.exports = {
  token: required("DISCORD_TOKEN"),
  guildId: required("GUILD_ID"),
  staffRoleId: process.env.STAFF_ROLE_ID?.trim() || null,
  ticketCategoryId: process.env.TICKET_CATEGORY_ID?.trim() || null,
  staffChannelId: process.env.STAFF_CHANNEL_ID?.trim() || "1580756754755616868",
  transactionLogChannelId:
    process.env.TRANSACTION_LOG_CHANNEL_ID?.trim() || "1580747796066078730",
  prefix: process.env.PREFIX?.trim() || "h!",
  databasePath: process.env.DATABASE_PATH?.trim() || "./data/middleman.sqlite",
  bannerPath: require("node:path").join(__dirname, "..", "assets", "middleman.webp"),
  bannerReferenceChannelId: "1554182978945548308",
  bannerReferenceMessageId: "1572104971036393504",
  bannerUrl:
    "https://cdn.discordapp.com/attachments/1554182978945548308/1580781224354648193/middleman.webp?ex=6b1cb8bd&is=6b1b673d&hm=4be5d01ecb47bd476995485ba737d7a405469da5ff2c709cf117d4dbb270c0aa",
  panelBannerUrl:
    "https://cdn.discordapp.com/attachments/1554182978945548308/1582346932305531061/middleman.webp?ex=6b226aeb&is=6b21196b&hm=e03f5692083bbf3ff86b7d8c6422e6829f9a6cbaa22f9d391865aa0fee224033",
};
