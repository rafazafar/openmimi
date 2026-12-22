-- What a public link shows, and the password it asks for (salt and hash, NULL: none).
ALTER TABLE public_links ADD COLUMN transcript INTEGER NOT NULL DEFAULT 1 CHECK (transcript IN (0, 1));
ALTER TABLE public_links ADD COLUMN notes INTEGER NOT NULL DEFAULT 1 CHECK (notes IN (0, 1));
ALTER TABLE public_links ADD COLUMN password TEXT;
