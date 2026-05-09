# Gmail Agentic Replier

This is a Node.js email agent that signs in to Gmail with OAuth, reads matching unread emails, asks OpenAI to write a reply, and either creates Gmail drafts or sends replies automatically.

It defaults to draft mode so you can review replies before anything leaves your mailbox.

## Setup

1. Copy the environment file:

   ```powershell
   Copy-Item .env.example .env
   ```

2. Fill in `.env`:

   - `OPENAI_API_KEY`
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`

3. Create Google OAuth credentials:

   - Go to Google Cloud Console.
   - Enable the Gmail API.
   - Create an OAuth Client ID with application type `Desktop app`.
   - Put the client ID and secret in `.env`.

4. Authorize Gmail:

   ```powershell
   npm run auth
   ```

   Open the printed URL, approve access, and paste the authorization code back into the terminal. The token is stored in `token.json`.

## Run

Process matching emails once:

```powershell
npm run once
```

Run continuously on the cron schedule from `.env`:

```powershell
npm start
```

## Sending Mode

By default:

```env
SEND_MODE=draft
```

To send replies immediately:

```env
SEND_MODE=send
```

Use `send` mode carefully. The agent labels handled messages with `AI_AGENT_HANDLED` so it does not reply to the same message repeatedly.

## Useful Filters

The default query is:

```env
GMAIL_QUERY=is:unread newer_than:7d -label:AI_AGENT_HANDLED
```

Examples:

```env
GMAIL_QUERY=is:unread from:customer@example.com -label:AI_AGENT_HANDLED
GMAIL_QUERY=is:unread subject:(support) newer_than:2d -label:AI_AGENT_HANDLED
```

The agent skips obvious no-reply, automated, bulk, and mailing-list messages.
