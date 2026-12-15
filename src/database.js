const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");
const config = require("./config");

const dbPath = path.resolve(config.databasePath);
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    ticket_channel_id TEXT NOT NULL UNIQUE,
    seller_id TEXT NOT NULL,
    buyer_id TEXT,
    type TEXT NOT NULL,
    pix_key TEXT,
    pix_sender_id TEXT,
    participant_id TEXT,
    amount REAL,
    fee REAL,
    amount_informed_by TEXT,
    pix_reference TEXT,
    status TEXT NOT NULL DEFAULT 'waiting_for_buyer',
    staff_message_id TEXT,
    payment_confirmed_at INTEGER,
    crown_release_at INTEGER,
    crown_notified_at INTEGER,
    completed_at INTEGER,
    completion_log_message_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS crown_confirmations (
    transaction_id TEXT NOT NULL REFERENCES transactions(id),
    user_id TEXT NOT NULL,
    confirmed_at INTEGER NOT NULL,
    PRIMARY KEY (transaction_id, user_id)
  );
`);

const transactionColumns = db.prepare("PRAGMA table_info(transactions)").all();
if (!transactionColumns.some((column) => column.name === "completion_log_message_id")) {
  db.exec("ALTER TABLE transactions ADD COLUMN completion_log_message_id TEXT");
}
if (!transactionColumns.some((column) => column.name === "participant_id")) {
  db.exec("ALTER TABLE transactions ADD COLUMN participant_id TEXT");
}
if (!transactionColumns.some((column) => column.name === "amount_informed_by")) {
  db.exec("ALTER TABLE transactions ADD COLUMN amount_informed_by TEXT");
}
if (!transactionColumns.some((column) => column.name === "pix_reference")) {
  db.exec("ALTER TABLE transactions ADD COLUMN pix_reference TEXT");
}

const statements = {
  byChannel: db.prepare("SELECT * FROM transactions WHERE ticket_channel_id = ?"),
  byId: db.prepare("SELECT * FROM transactions WHERE id = ?"),
  byStaffMessage: db.prepare("SELECT * FROM transactions WHERE staff_message_id = ?"),
  create: db.prepare(`
    INSERT INTO transactions (id, guild_id, ticket_channel_id, seller_id, type, created_at)
    VALUES (@id, @guild_id, @ticket_channel_id, @seller_id, @type, @created_at)
  `),
  setPix: db.prepare(`
    UPDATE transactions SET pix_key = ?, pix_sender_id = ?, buyer_id = ?,
      status = 'awaiting_amount'
    WHERE id = ? AND status = 'waiting_for_buyer'
  `),
  setStaffMessage: db.prepare(
    "UPDATE transactions SET staff_message_id = ? WHERE id = ?",
  ),
  setParticipant: db.prepare(
    "UPDATE transactions SET participant_id = ? WHERE id = ?",
  ),
  setAmount: db.prepare(`
    UPDATE transactions
    SET amount = ?, fee = ?, amount_informed_by = ?, pix_reference = COALESCE(pix_reference, ?),
      status = 'awaiting_payment'
    WHERE id = ? AND status IN ('awaiting_amount', 'awaiting_payment')
  `),
  confirmPayment: db.prepare(`
    UPDATE transactions
    SET status = 'payment_confirmed', payment_confirmed_at = ?, crown_release_at = ?
    WHERE id = ? AND status = 'awaiting_payment'
  `),
  dueCrown: db.prepare(`
    SELECT * FROM transactions
    WHERE status = 'payment_confirmed' AND crown_release_at <= ? AND crown_notified_at IS NULL
  `),
  markCrownNotified: db.prepare(
    "UPDATE transactions SET crown_notified_at = ? WHERE id = ? AND crown_notified_at IS NULL",
  ),
  addCrown: db.prepare(`
    INSERT OR IGNORE INTO crown_confirmations (transaction_id, user_id, confirmed_at)
    VALUES (?, ?, ?)
  `),
  countCrowns: db.prepare(
    "SELECT COUNT(*) AS count FROM crown_confirmations WHERE transaction_id = ?",
  ),
  cancel: db.prepare(`
    UPDATE transactions SET status = 'cancelled'
    WHERE id = ? AND status NOT IN ('completed', 'cancelled')
  `),
  complete: db.prepare(`
    UPDATE transactions SET status = 'completed', completed_at = ?
    WHERE id = ? AND status = 'payment_confirmed'
  `),
  pendingCompletionLogs: db.prepare(`
    SELECT * FROM transactions
    WHERE status = 'completed' AND completion_log_message_id IS NULL
    ORDER BY completed_at
  `),
  markCompletionLogged: db.prepare(
    "UPDATE transactions SET completion_log_message_id = ? WHERE id = ? AND completion_log_message_id IS NULL",
  ),
  latestPending: db.prepare(`
    SELECT * FROM transactions
    WHERE status = 'awaiting_payment' ORDER BY created_at DESC LIMIT 2
  `),
};

function getByChannel(channelId) {
  return statements.byChannel.get(channelId);
}

function getById(id) {
  return statements.byId.get(id);
}

function getByStaffMessage(messageId) {
  return statements.byStaffMessage.get(messageId);
}

function createTransaction(data) {
  statements.create.run(data);
  return getById(data.id);
}

function setPix(transactionId, pixKey, sellerId, buyerId) {
  return statements.setPix.run(pixKey, sellerId, buyerId, transactionId).changes === 1;
}

function setStaffMessage(transactionId, messageId) {
  statements.setStaffMessage.run(messageId, transactionId);
}

function setParticipant(transactionId, participantId) {
  return statements.setParticipant.run(participantId, transactionId).changes === 1;
}

function setAmount(transactionId, amount, fee, informedBy, pixReference) {
  return statements.setAmount.run(amount, fee, informedBy, pixReference, transactionId).changes === 1;
}

function confirmPayment(transactionId, now) {
  return statements.confirmPayment.run(now, now + 50_000, transactionId).changes === 1;
}

function dueCrown(now) {
  return statements.dueCrown.all(now);
}

function markCrownNotified(transactionId, now) {
  statements.markCrownNotified.run(now, transactionId);
}

function addCrownConfirmation(transactionId, userId, now) {
  return statements.addCrown.run(transactionId, userId, now).changes === 1;
}

function crownCount(transactionId) {
  return statements.countCrowns.get(transactionId).count;
}

function cancelTransaction(transactionId) {
  return statements.cancel.run(transactionId).changes === 1;
}

function completeTransaction(transactionId, now) {
  return statements.complete.run(now, transactionId).changes === 1;
}

function pendingCompletionLogs() {
  return statements.pendingCompletionLogs.all();
}

function markCompletionLogged(transactionId, messageId) {
  return statements.markCompletionLogged.run(messageId, transactionId).changes === 1;
}

function latestPending() {
  return statements.latestPending.all();
}

module.exports = {
  db,
  getByChannel,
  getById,
  getByStaffMessage,
  createTransaction,
  setPix,
  setStaffMessage,
  setParticipant,
  setAmount,
  confirmPayment,
  dueCrown,
  markCrownNotified,
  addCrownConfirmation,
  crownCount,
  cancelTransaction,
  completeTransaction,
  pendingCompletionLogs,
  markCompletionLogged,
  latestPending,
};
