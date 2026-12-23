-- When a refresh token was exchanged for a new one, apart from being revoked by a log-out or a reset.
ALTER TABLE "RefreshToken" ADD COLUMN "rotatedAt" TIMESTAMP(3);
