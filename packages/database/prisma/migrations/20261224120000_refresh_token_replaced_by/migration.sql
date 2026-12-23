-- Which token replaced an exchanged one, so an answer that never reached the browser can be told from a copied token,
-- and which sign-in it belongs to, so an old copy cannot end the sessions opened after it.
ALTER TABLE "RefreshToken" ADD COLUMN "replacedById" TEXT, ADD COLUMN "sessionId" TEXT;
