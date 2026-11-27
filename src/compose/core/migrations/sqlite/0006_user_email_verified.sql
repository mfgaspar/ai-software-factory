-- Whether the identity provider vouched for a user's email. Only a verified email claims a
-- role given to that email before the person signed in.
ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
