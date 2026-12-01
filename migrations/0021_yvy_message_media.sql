-- Persist image/file attachment preview URL & type on Yvy chat messages
ALTER TABLE yvy_messages ADD COLUMN attachment_url TEXT;
ALTER TABLE yvy_messages ADD COLUMN attachment_type TEXT;
