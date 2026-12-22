-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "franchise_fees_enabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "pos_sync_status" (
    "entity_id" UUID NOT NULL,
    "last_success_at" TIMESTAMP(3),
    "last_success_through" DATE,
    "last_error_at" TIMESTAMP(3),
    "last_error" TEXT,

    CONSTRAINT "pos_sync_status_pkey" PRIMARY KEY ("entity_id")
);

-- AddForeignKey
ALTER TABLE "pos_sync_status" ADD CONSTRAINT "pos_sync_status_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Every organization that already exists keeps its franchise fee pages and checks (new ones start with them off).
UPDATE "organizations" SET "franchise_fees_enabled" = true;
