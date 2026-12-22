-- Learning v2 (Task 4, 2026-12-22): adaptive quiz attempts, graded answers and
-- lesson completions. Additive only: three new tables, no change to existing ones.
-- The curriculum itself lives in services/api/src/learning/curriculum.

-- CreateTable
CREATE TABLE "LearningQuizAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "questions" JSONB NOT NULL,
    "total" INTEGER NOT NULL,
    "answered" INTEGER NOT NULL DEFAULT 0,
    "correct" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "LearningQuizAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LearningAnswer" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "objectiveId" TEXT NOT NULL,
    "concept" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "difficulty" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "response" JSONB NOT NULL,
    "correct" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LearningAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LearningLessonCompletion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LearningLessonCompletion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LearningQuizAttempt_userId_lessonId_createdAt_idx" ON "LearningQuizAttempt"("userId", "lessonId", "createdAt");

-- CreateIndex
CREATE INDEX "LearningQuizAttempt_userId_createdAt_idx" ON "LearningQuizAttempt"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "LearningAnswer_userId_objectiveId_idx" ON "LearningAnswer"("userId", "objectiveId");

-- CreateIndex
CREATE INDEX "LearningAnswer_userId_createdAt_idx" ON "LearningAnswer"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LearningAnswer_attemptId_position_key" ON "LearningAnswer"("attemptId", "position");

-- CreateIndex
CREATE INDEX "LearningLessonCompletion_userId_idx" ON "LearningLessonCompletion"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "LearningLessonCompletion_userId_lessonId_key" ON "LearningLessonCompletion"("userId", "lessonId");

-- AddForeignKey
ALTER TABLE "LearningQuizAttempt" ADD CONSTRAINT "LearningQuizAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningAnswer" ADD CONSTRAINT "LearningAnswer_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "LearningQuizAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningLessonCompletion" ADD CONSTRAINT "LearningLessonCompletion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

