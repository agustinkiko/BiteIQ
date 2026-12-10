-- Until this release nobody could sign up: the person who runs the server made
-- every password account, and Google accounts needed an allowed, verified
-- address. Mark them confirmed, so turning on email does not ask them to
-- confirm an address the owner already vouched for.
UPDATE "user" SET "email_verified" = true WHERE "email_verified" = false;
