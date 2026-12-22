-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "staff_app_enabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "staff_login_tokens" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "digest" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_login_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_sessions" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "digest" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_login_tokens_digest_key" ON "staff_login_tokens"("digest");

-- CreateIndex
CREATE INDEX "staff_login_tokens_employee_id_created_at_idx" ON "staff_login_tokens"("employee_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "staff_sessions_digest_key" ON "staff_sessions"("digest");

-- CreateIndex
CREATE INDEX "staff_sessions_employee_id_idx" ON "staff_sessions"("employee_id");

-- AddForeignKey
ALTER TABLE "staff_login_tokens" ADD CONSTRAINT "staff_login_tokens_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_sessions" ADD CONSTRAINT "staff_sessions_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

