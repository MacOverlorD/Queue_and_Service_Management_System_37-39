-- F-12b (#67, FR-19, BR-14): operator-marked priority. Additive: every existing entry becomes NORMAL, nothing else changes.
-- Checked: this migration does not drop or touch the D-13 or the F-12a partial unique indexes on "QueueEntry".

-- CreateEnum
CREATE TYPE "EntryPriority" AS ENUM ('NORMAL', 'PRIORITY');

-- AlterTable
ALTER TABLE "QueueEntry" ADD COLUMN "priority" "EntryPriority" NOT NULL DEFAULT 'NORMAL',
ADD COLUMN "priorityMarkedById" INTEGER;

-- AddForeignKey
ALTER TABLE "QueueEntry" ADD CONSTRAINT "QueueEntry_priorityMarkedById_fkey" FOREIGN KEY ("priorityMarkedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
