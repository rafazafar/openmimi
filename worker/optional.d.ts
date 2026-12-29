// Settings a server may leave out. Wrangler can't generate these, because .dev.vars.example keeps them commented out.
interface __BaseEnv_Env {
  DISCORD_TOKEN?: string;
  DISCORD_PUBLIC_KEY?: string;
  ENCRYPTION_KEY?: string;
  INTEGRATION_ENCRYPTION_KEY?: string;
  RECORDER_SOURCES?: string;
  RECORDER_CREDENTIALS?: string;
  ELEVENLABS_API_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  SUMMARY_MODEL?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  MICROSOFT_CLIENT_ID?: string;
  MICROSOFT_CLIENT_SECRET?: string;
  MICROSOFT_TENANT?: string;
}
interface __BaseEnv_Env {
  KNOWLEDGE_API_KEY?: string;
  KNOWLEDGE_BASE_URL?: string;
  KNOWLEDGE_MODEL?: string;
  KNOWLEDGE_EFFORT?: string;
}
