-- CreateTable
CREATE TABLE "QuestionReview" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "flags" TEXT NOT NULL,
    "operatorId" TEXT NOT NULL,
    "operatorEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuestionReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QuestionReview_templateId_createdAt_idx" ON "QuestionReview"("templateId", "createdAt");
