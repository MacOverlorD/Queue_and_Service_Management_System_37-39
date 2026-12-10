-- F-12a (#67, FR-18, BR-05 revised, G-02): counters. Additive: no existing row loses or changes a value.
-- Checked: this migration does not drop or touch the D-13 partial unique index on "QueueEntry".

-- CreateTable
CREATE TABLE "Counter" (
    "id" SERIAL NOT NULL,
    "queueId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Counter_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Counter_queueId_name_key" ON "Counter"("queueId", "name");

-- AddForeignKey
ALTER TABLE "Counter" ADD CONSTRAINT "Counter_queueId_fkey" FOREIGN KEY ("queueId") REFERENCES "Queue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "QueueEntry" ADD COLUMN "counterId" INTEGER;

-- AddForeignKey
ALTER TABLE "QueueEntry" ADD CONSTRAINT "QueueEntry_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "Counter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing data: every queue gets "Counter 1"; entries that are CALLED or SERVING now are at that counter.
-- Entries that are waiting or final keep counterId NULL, and no number or status changes.
INSERT INTO "Counter" ("queueId", "name") SELECT "id", 'Counter 1' FROM "Queue";
UPDATE "QueueEntry" e SET "counterId" = c."id"
FROM "Counter" c
WHERE c."queueId" = e."queueId" AND c."name" = 'Counter 1' AND e."status" IN ('CALLED', 'SERVING');

-- BR-05 (revised) / G-02: at most one active entry per counter, enforced by PostgreSQL.
-- Prisma cannot express a partial unique index, so it is written by hand. The old per-queue rule was
-- only an application check (no index), so nothing is dropped.
CREATE UNIQUE INDEX "QueueEntry_one_active_per_counter"
ON "QueueEntry" ("counterId")
WHERE "status" IN ('CALLED', 'SERVING');
