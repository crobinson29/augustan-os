-- CreateTable
CREATE TABLE "toast_connections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "api_host" TEXT NOT NULL,
    "credentials" TEXT NOT NULL,
    "client_id_hint" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "toast_connections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "toast_connections_organization_id_key" ON "toast_connections"("organization_id");

-- AddForeignKey
ALTER TABLE "toast_connections" ADD CONSTRAINT "toast_connections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

