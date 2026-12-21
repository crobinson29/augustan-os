-- CreateEnum
CREATE TYPE "MonthCloseStatus" AS ENUM ('OPEN', 'CLOSED');

-- AlterTable
ALTER TABLE "entities" ADD COLUMN     "months_closed_through" DATE;

-- CreateTable
CREATE TABLE "month_closes" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "status" "MonthCloseStatus" NOT NULL DEFAULT 'OPEN',
    "started_by_id" UUID,
    "closed_by_id" UUID,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "month_closes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "month_close_tasks" (
    "id" UUID NOT NULL,
    "month_close_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "done_by_id" UUID,
    "done_at" TIMESTAMP(3),

    CONSTRAINT "month_close_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "close_task_templates" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "close_task_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "month_closes_entity_id_month_key" ON "month_closes"("entity_id", "month");

-- CreateIndex
CREATE INDEX "month_close_tasks_month_close_id_idx" ON "month_close_tasks"("month_close_id");

-- CreateIndex
CREATE INDEX "close_task_templates_entity_id_idx" ON "close_task_templates"("entity_id");

-- AddForeignKey
ALTER TABLE "month_closes" ADD CONSTRAINT "month_closes_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "month_close_tasks" ADD CONSTRAINT "month_close_tasks_month_close_id_fkey" FOREIGN KEY ("month_close_id") REFERENCES "month_closes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "close_task_templates" ADD CONSTRAINT "close_task_templates_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

