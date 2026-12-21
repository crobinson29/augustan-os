-- CreateTable
CREATE TABLE "app_maintenance" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "on" BOOLEAN NOT NULL DEFAULT false,
    "commit_sha" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_maintenance_pkey" PRIMARY KEY ("id")
);
