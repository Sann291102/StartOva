-- The pause after a losing trade. 0 is no pause: nobody gets one before they choose it.
ALTER TABLE "DisciplineSession" ADD COLUMN "pauseMinutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "DisciplineRules" ADD COLUMN "pauseMinutes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "nextPauseMinutes" INTEGER;
