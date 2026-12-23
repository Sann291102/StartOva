-- Which version of the Terms and the Privacy notice a person accepted.
-- "termsAcceptedAt" already says when. Accounts that accepted before this
-- column keep their date and have no version.
ALTER TABLE "User" ADD COLUMN "termsVersion" TEXT;
