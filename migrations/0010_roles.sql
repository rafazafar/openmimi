-- What someone may do for the whole workspace. The account named in ADMIN_EMAIL is an admin whatever this says.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member'));
