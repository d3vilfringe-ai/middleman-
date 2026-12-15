# Middleman RP — Discord.js v14

Bot de Middleman para negociações de RP, com comandos por prefixo, Discord Components V2 e SQLite local. Não usa slash commands nem embeds.

## Requisitos

- Node.js 20.18 ou superior
- Um bot de Discord com **Message Content Intent** e **Server Members Intent** habilitados no Developer Portal
- Permissões do bot: View Channels, Manage Channels, Send Messages, Read Message History e Attach Files

## Instalação e execução

```bash
npm install
cp .env.example .env
```

Edite `.env`: informe `DISCORD_TOKEN` e `GUILD_ID`. Configure também `STAFF_ROLE_ID` se a equipe usa um cargo próprio e, opcionalmente, `TICKET_CATEGORY_ID`. Os canais de conferência e logs já têm os IDs solicitados.

```bash
npm start
```

Para validar a sintaxe dos módulos:

```bash
npm run check
```

O SQLite é criado automaticamente em `data/middleman.sqlite`. O bot precisa estar online para receber comandos; negociações, valores e confirmações ficam persistidos entre reinicializações.

## Uso

- `h!painel` — staff publica o painel no canal atual.
- `h!pix Pix: <chave_ou_codigo>` — comprador envia os dados no canal privado. A mensagem é apagada após ser salva e enviada à conferência da staff.
- Quem abriu o ticket registra o valor pelo botão **Informar valor**.
- Ao salvar o valor, o bot tenta enviar ao comprador uma referência aleatória da negociação por DM. Essa referência é somente um identificador interno, não é uma chave Pix válida nem um destino para pagamento; falha de DM não impede a negociação.
- A staff confirma pelo botão no canal de conferência ou responde à mensagem da negociação com `h!confirmar`.
- Após 50 segundos da confirmação do pagamento, comprador e vendedor confirmam a entrega pelo botão da coroa. Duas confirmações concluem e registram a transação.

No painel, **Simular valor** e **Como funciona** respondem de forma privada. As taxas são: Geral, R$ 10 abaixo de R$ 100 e 10% a partir de R$ 100; Robux, 5%; Nitro Gift, R$ 3 fixos.

O bot tenta carregar o banner informado e anexá-lo no momento da confirmação. Para garantir o banner mesmo se o link temporário do Discord expirar, salve a imagem em `assets/middleman.webp`; sem acesso ao link nem arquivo local, o bot registra o erro e anexa uma arte de fallback. O card de conclusão é gerado localmente com Canvas.