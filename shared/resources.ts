/** What one person owns. `trash` is counted apart from `records`, and `bytes` covers both. */
export type Owned = { records: number; trash: number; folders: number; bytes: number };
/** `unowned` was made with a shared password or before accounts, and is open to everyone. */
export type Resources = { people: (Owned & { id: string })[]; unowned: Owned };
