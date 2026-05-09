const cron = require("node-cron");
const OpenAI = require("openai");
require("dotenv").config({ quiet: true });

const { google } = require("googleapis");
const { authorize } = require("./auth");

let openai;

function getOpenAI() {
  if (!openai) {
    openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return openai;
}

function envNumber(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function decodeBase64Url(value = "") {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

function header(message, name) {
  const headers = message.payload?.headers || [];
  return headers.find((item) => item.name.toLowerCase() === name.toLowerCase())?.value || "";
}

function collectTextParts(payload, parts = []) {
  if (!payload) return parts;
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    parts.push(decodeBase64Url(payload.body.data));
  }
  for (const part of payload.parts || []) {
    collectTextParts(part, parts);
  }
  return parts;
}

function emailAddress(value) {
  const match = value.match(/<([^>]+)>/);
  return (match ? match[1] : value).trim();
}

function shouldSkip(message) {
  const from = header(message, "From").toLowerCase();
  const autoSubmitted = header(message, "Auto-Submitted").toLowerCase();
  const precedence = header(message, "Precedence").toLowerCase();
  const listId = header(message, "List-Id");

  return (
    !from ||
    from.includes("no-reply") ||
    from.includes("noreply") ||
    autoSubmitted.includes("auto") ||
    ["bulk", "list", "junk"].includes(precedence) ||
    Boolean(listId)
  );
}

function buildRawEmail({ to, subject, body, inReplyTo, references }) {
  const headers = [
    `To: ${to}`,
    `Subject: ${subject.startsWith("Re:") ? subject : `Re: ${subject}`}`,
    "Content-Type: text/plain; charset=utf-8",
    "MIME-Version: 1.0"
  ];

  if (inReplyTo) headers.push(`In-Reply-To: ${inReplyTo}`);
  if (references || inReplyTo) headers.push(`References: ${[references, inReplyTo].filter(Boolean).join(" ")}`);

  const raw = `${headers.join("\r\n")}\r\n\r\n${body}`;
  return Buffer.from(raw).toString("base64url");
}

async function ensureLabel(gmail, labelName) {
  const { data } = await gmail.users.labels.list({ userId: "me" });
  const existing = (data.labels || []).find((label) => label.name === labelName);
  if (existing) return existing.id;

  const created = await gmail.users.labels.create({
    userId: "me",
    requestBody: {
      name: labelName,
      labelListVisibility: "labelShow",
      messageListVisibility: "show"
    }
  });
  return created.data.id;
}

async function generateReply(message) {
  const from = header(message, "From");
  const subject = header(message, "Subject") || "(no subject)";
  const date = header(message, "Date");
  const body = collectTextParts(message.payload).join("\n\n").trim().slice(0, 12000);

  const response = await getOpenAI().responses.create({
    model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
    input: [
      {
        role: "system",
        content: [
          process.env.BUSINESS_CONTEXT || "You are replying on behalf of the mailbox owner.",
          "Write a concise, natural email reply.",
          "Do not promise payments, contracts, legal conclusions, medical advice, password resets, or irreversible actions.",
          "If the email asks for something you cannot know, ask a focused clarifying question.",
          `Use this signature if appropriate: ${process.env.REPLY_SIGNATURE || "Best,"}`
        ].join("\n")
      },
      {
        role: "user",
        content: `From: ${from}\nDate: ${date}\nSubject: ${subject}\n\nEmail body:\n${body || "(No readable plain text body found.)"}`
      }
    ]
  });

  return response.output_text.trim();
}

async function processEmail(gmail, message, handledLabelId) {
  if (shouldSkip(message)) {
    console.log(`Skipped ${message.id}: automated/list/no-reply sender`);
    return;
  }

  const to = emailAddress(header(message, "From"));
  const subject = header(message, "Subject") || "(no subject)";
  const raw = buildRawEmail({
    to,
    subject,
    body: await generateReply(message),
    inReplyTo: header(message, "Message-ID"),
    references: header(message, "References")
  });

  const sendMode = (process.env.SEND_MODE || "draft").toLowerCase();
  if (sendMode === "send") {
    await gmail.users.messages.send({
      userId: "me",
      requestBody: { raw, threadId: message.threadId }
    });
    console.log(`Sent reply to ${to} for "${subject}"`);
  } else {
    await gmail.users.drafts.create({
      userId: "me",
      requestBody: { message: { raw, threadId: message.threadId } }
    });
    console.log(`Created draft reply to ${to} for "${subject}"`);
  }

  await gmail.users.messages.modify({
    userId: "me",
    id: message.id,
    requestBody: {
      addLabelIds: [handledLabelId],
      removeLabelIds: sendMode === "send" ? ["UNREAD"] : []
    }
  });
}

async function runOnce() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("Missing OPENAI_API_KEY. Copy .env.example to .env and fill it in.");
  }

  const auth = await authorize();
  const gmail = google.gmail({ version: "v1", auth });
  const handledLabel = process.env.HANDLED_LABEL || "AI_AGENT_HANDLED";
  const handledLabelId = await ensureLabel(gmail, handledLabel);
  const maxResults = envNumber("MAX_EMAILS_PER_RUN", 5);
  const query = process.env.GMAIL_QUERY || `is:unread newer_than:7d -label:${handledLabel}`;

  const { data } = await gmail.users.messages.list({
    userId: "me",
    q: query,
    maxResults
  });

  const messages = data.messages || [];
  if (messages.length === 0) {
    console.log("No matching emails found.");
    return;
  }

  for (const item of messages) {
    const { data: message } = await gmail.users.messages.get({
      userId: "me",
      id: item.id,
      format: "full"
    });
    await processEmail(gmail, message, handledLabelId);
  }
}

async function main() {
  if (process.argv.includes("--once")) {
    await runOnce();
    return;
  }

  const schedule = process.env.CRON_SCHEDULE || "*/5 * * * *";
  console.log(`Email agent running on schedule "${schedule}" in ${process.env.SEND_MODE || "draft"} mode.`);
  await runOnce();
  cron.schedule(schedule, () => {
    runOnce().catch((error) => console.error(error.message));
  });
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { runOnce };
