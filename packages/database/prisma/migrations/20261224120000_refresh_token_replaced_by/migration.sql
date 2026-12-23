-- Which token replaced an exchanged one, so an answer that never reached the browser can be told from a copied token.
ALTER TABLE "RefreshToken" ADD COLUMN "replacedById" TEXT;
