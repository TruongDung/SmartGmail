const fs = require("fs/promises");
const readline = require("readline/promises");
const { stdin: input, stdout: output } = require("process");
require("dotenv").config({ quiet: true });

const { google } = require("googleapis");

const TOKEN_PATH = "token.json";
const SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.send"
];

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

function createOAuthClient() {
  return new google.auth.OAuth2(
    requiredEnv("GOOGLE_CLIENT_ID"),
    requiredEnv("GOOGLE_CLIENT_SECRET"),
    process.env.GOOGLE_REDIRECT_URI || "http://localhost"
  );
}

async function loadSavedCredentials(oAuth2Client) {
  try {
    const token = JSON.parse(await fs.readFile(TOKEN_PATH, "utf8"));
    oAuth2Client.setCredentials(token);
    return oAuth2Client;
  } catch {
    return null;
  }
}

async function authorize() {
  const oAuth2Client = createOAuthClient();
  const existing = await loadSavedCredentials(oAuth2Client);
  if (existing) return existing;

  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES
  });

  console.log("Authorize this app by opening this URL:");
  console.log(authUrl);

  const rl = readline.createInterface({ input, output });
  const code = await rl.question("Paste the authorization code here: ");
  rl.close();

  const { tokens } = await oAuth2Client.getToken(code.trim());
  oAuth2Client.setCredentials(tokens);
  await fs.writeFile(TOKEN_PATH, JSON.stringify(tokens, null, 2));
  console.log(`Saved OAuth token to ${TOKEN_PATH}`);
  return oAuth2Client;
}

if (require.main === module) {
  authorize().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { authorize };
