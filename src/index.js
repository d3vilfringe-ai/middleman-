const { Client, GatewayIntentBits, Partials } = require("discord.js");
const config = require("./config");
const { install } = require("./bot");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel],
});

install(client);

client.login(config.token).catch((error) => {
  console.error("Não foi possível iniciar o bot:", error);
  process.exitCode = 1;
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    client.destroy();
    process.exit(0);
  });
}
