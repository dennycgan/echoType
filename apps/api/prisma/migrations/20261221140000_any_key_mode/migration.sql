-- AlterTable
ALTER TABLE "courses" ADD COLUMN "unscoredCharCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "typing_sessions" ADD COLUMN "usedAnyKey" BOOLEAN NOT NULL DEFAULT false;
