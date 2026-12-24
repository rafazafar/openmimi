// Settings a server may leave out. Wrangler can't generate these, because .dev.vars.example keeps them commented out.
interface __BaseEnv_Env {
  RECORDER_ENCRYPTION_KEY?: string;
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
