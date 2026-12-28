CREATE TABLE recorder_connections_new (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 67 AND substr(id,1,3) = 'rc_'),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 100),
  provider TEXT NOT NULL CHECK (provider IN
    ('storage','comu','plaud','omi','pocket','clip','essential','onemira','hidock')),
  paths TEXT NOT NULL CHECK (json_valid(paths) AND json_type(paths) = 'array'
    AND json_array_length(paths) > 0),
  uid TEXT,
  folder_id TEXT,
  organization TEXT,
  audio_hosts TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(audio_hosts) AND json_type(audio_hosts) = 'array'),
  model TEXT,
  firmware TEXT,
  endpoint TEXT,
  tools TEXT CHECK (tools IS NULL OR (json_valid(tools) AND json_type(tools) = 'object')),
  local INTEGER NOT NULL DEFAULT 0 CHECK (local IN (0,1)),
  unofficial INTEGER NOT NULL DEFAULT 0 CHECK (unofficial IN (0,1)),
  experimental INTEGER NOT NULL DEFAULT 0 CHECK (experimental IN (0,1)),
  credentials_ciphertext TEXT,
  credentials_iv TEXT,
  credentials_key_id TEXT,
  webhook_id TEXT UNIQUE CHECK (webhook_id IS NULL OR
    (length(webhook_id) = 67 AND substr(webhook_id,1,3) = 'wh_')),
  webhook_secret_ciphertext TEXT,
  webhook_secret_iv TEXT,
  webhook_secret_key_id TEXT,
  previous_webhook_secret_ciphertext TEXT,
  previous_webhook_secret_iv TEXT,
  previous_webhook_secret_key_id TEXT,
  rotated_at INTEGER,
  bridge_token_hash TEXT CHECK (bridge_token_hash IS NULL OR
    (length(bridge_token_hash) = 64 AND bridge_token_hash NOT GLOB '*[^0-9a-f]*')),
  bridge_token_created_at INTEGER,
  status TEXT NOT NULL DEFAULT 'untested'
    CHECK (status IN ('untested','ready','active','syncing','needs_reconnect','error')),
  last_sync_at INTEGER,
  last_error TEXT CHECK (last_error IS NULL OR last_error IN
    ('reconnect','unsupported','unavailable','destination','encryption','invalid_grant','rate_limited')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  ingest_revision INTEGER NOT NULL DEFAULT 1 CHECK (ingest_revision > 0),
  auth_mode TEXT NOT NULL DEFAULT 'manual' CHECK (auth_mode IN ('manual','oauth')),
  account_id TEXT,
  account_label TEXT,
  token_expires_at INTEGER,
  oauth_origin TEXT,
  auto_sync INTEGER NOT NULL DEFAULT 0 CHECK (auto_sync IN (0,1)),
  sync_options TEXT CHECK (sync_options IS NULL OR (json_valid(sync_options) AND json_type(sync_options) = 'object')),
  last_sync_summary TEXT CHECK (last_sync_summary IS NULL OR (json_valid(last_sync_summary) AND json_type(last_sync_summary) = 'object')),
  last_error_detail TEXT,
  CHECK ((credentials_ciphertext IS NULL) = (credentials_iv IS NULL)
     AND (credentials_ciphertext IS NULL) = (credentials_key_id IS NULL)),
  CHECK ((webhook_id IS NULL) = (webhook_secret_ciphertext IS NULL)
     AND (webhook_id IS NULL) = (webhook_secret_iv IS NULL)
     AND (webhook_id IS NULL) = (webhook_secret_key_id IS NULL)),
  CHECK (webhook_id IS NULL OR (provider IN ('omi','pocket') AND uid IS NOT NULL)),
  CHECK ((rotated_at IS NULL) = (previous_webhook_secret_ciphertext IS NULL)
     AND (rotated_at IS NULL) = (previous_webhook_secret_iv IS NULL)
     AND (rotated_at IS NULL) = (previous_webhook_secret_key_id IS NULL)
     AND (rotated_at IS NULL OR webhook_id IS NOT NULL)),
  CHECK ((bridge_token_hash IS NULL) = (bridge_token_created_at IS NULL))
);

INSERT INTO recorder_connections_new (
  id,user_id,label,provider,paths,uid,folder_id,organization,audio_hosts,model,firmware,endpoint,tools,
  local,unofficial,experimental,credentials_ciphertext,credentials_iv,credentials_key_id,
  webhook_id,webhook_secret_ciphertext,webhook_secret_iv,webhook_secret_key_id,
  previous_webhook_secret_ciphertext,previous_webhook_secret_iv,previous_webhook_secret_key_id,
  rotated_at,bridge_token_hash,bridge_token_created_at,status,last_sync_at,last_error,
  created_at,updated_at,revision,ingest_revision
)
SELECT
  id,user_id,label,provider,paths,uid,folder_id,organization,audio_hosts,model,firmware,endpoint,tools,
  local,unofficial,experimental,credentials_ciphertext,credentials_iv,credentials_key_id,
  webhook_id,webhook_secret_ciphertext,webhook_secret_iv,webhook_secret_key_id,
  previous_webhook_secret_ciphertext,previous_webhook_secret_iv,previous_webhook_secret_key_id,
  rotated_at,bridge_token_hash,bridge_token_created_at,status,last_sync_at,last_error,
  created_at,updated_at,revision,ingest_revision
FROM recorder_connections;

DROP TABLE recorder_connections;
ALTER TABLE recorder_connections_new RENAME TO recorder_connections;

CREATE UNIQUE INDEX recorder_storage_owner ON recorder_connections(user_id) WHERE provider='storage';
CREATE INDEX recorder_connections_owner
  ON recorder_connections(user_id, created_at DESC, id);
CREATE INDEX recorder_connections_rotation
  ON recorder_connections(rotated_at) WHERE rotated_at IS NOT NULL;
CREATE INDEX recorder_connections_auto_sync
  ON recorder_connections(provider, auth_mode, auto_sync, status);

CREATE TABLE plaud_oauth_clients (
  origin TEXT PRIMARY KEY NOT NULL,
  redirect_uri TEXT NOT NULL,
  authorization_endpoint TEXT NOT NULL,
  token_endpoint TEXT NOT NULL,
  registration_endpoint TEXT,
  resource TEXT,
  client_id TEXT NOT NULL,
  client_secret_ciphertext TEXT,
  client_secret_iv TEXT,
  client_secret_key_id TEXT,
  token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
  updated_at INTEGER NOT NULL,
  CHECK ((client_secret_ciphertext IS NULL) = (client_secret_iv IS NULL)
     AND (client_secret_ciphertext IS NULL) = (client_secret_key_id IS NULL))
);

CREATE TABLE plaud_oauth_states (
  state_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  code_verifier_ciphertext TEXT NOT NULL,
  code_verifier_iv TEXT NOT NULL,
  code_verifier_key_id TEXT NOT NULL,
  config TEXT NOT NULL CHECK (json_valid(config) AND json_type(config) = 'object'),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX plaud_oauth_states_expiry ON plaud_oauth_states(expires_at);
