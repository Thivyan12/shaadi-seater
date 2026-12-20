-- CreateEnum
CREATE TYPE "ArrangementType" AS ENUM ('ROW', 'TABLE');

-- CreateEnum
CREATE TYPE "PlanStatus" AS ENUM ('DRAFT', 'GENERATED', 'APPROVED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('HIGH', 'MEDIUM');

-- CreateEnum
CREATE TYPE "UnitType" AS ENUM ('ROW', 'TABLE');

-- CreateEnum
CREATE TYPE "AccessibilitySource" AS ENUM ('DEFAULT', 'ORGANISER');

-- CreateEnum
CREATE TYPE "SeatType" AS ENUM ('WARM', 'COLD', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ZoneSource" AS ENUM ('ORGANISER_SELECTED', 'NONE');

-- CreateEnum
CREATE TYPE "SeparationScope" AS ENUM ('ROW', 'TABLE');

-- CreateEnum
CREATE TYPE "RuleStrength" AS ENUM ('HARD');

-- CreateEnum
CREATE TYPE "AssignmentSource" AS ENUM ('AUTO', 'MANUAL');

-- CreateEnum
CREATE TYPE "UploadStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "StorageProvider" AS ENUM ('LOCAL');

-- CreateTable
CREATE TABLE "seating_plans" (
    "plan_id" SERIAL NOT NULL,
    "plan_name" TEXT NOT NULL,
    "plan_no" TEXT NOT NULL,
    "total_guests" INTEGER NOT NULL DEFAULT 0,
    "arrangement_type" "ArrangementType" NOT NULL,
    "unit_count" INTEGER NOT NULL,
    "seats_per_unit" INTEGER NOT NULL,
    "total_capacity" INTEGER NOT NULL,
    "section_count" INTEGER NOT NULL DEFAULT 1,
    "accessibility_config_source" "AccessibilitySource" NOT NULL DEFAULT 'DEFAULT',
    "status" "PlanStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seating_plans_pkey" PRIMARY KEY ("plan_id")
);

-- CreateTable
CREATE TABLE "guests" (
    "guest_id" SERIAL NOT NULL,
    "plan_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "group_id" TEXT,
    "age" INTEGER,
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "mobile_number" TEXT,
    "accessibility_required" BOOLEAN NOT NULL DEFAULT false,
    "warm_seat_requirement" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guests_pkey" PRIMARY KEY ("guest_id")
);

-- CreateTable
CREATE TABLE "venue_units" (
    "unit_id" SERIAL NOT NULL,
    "plan_id" INTEGER NOT NULL,
    "unit_type" "UnitType" NOT NULL,
    "unit_number" INTEGER NOT NULL,
    "capacity" INTEGER NOT NULL,
    "front_rank" INTEGER NOT NULL DEFAULT 0,
    "section_number" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "venue_units_pkey" PRIMARY KEY ("unit_id")
);

-- CreateTable
CREATE TABLE "seats" (
    "seat_id" SERIAL NOT NULL,
    "unit_id" INTEGER NOT NULL,
    "seat_number" INTEGER NOT NULL,
    "position_x" DOUBLE PRECISION,
    "position_y" DOUBLE PRECISION,
    "is_accessible" BOOLEAN NOT NULL DEFAULT false,
    "accessibility_source" "AccessibilitySource" NOT NULL DEFAULT 'DEFAULT',
    "seat_type" "SeatType" NOT NULL DEFAULT 'UNKNOWN',
    "zone_source" "ZoneSource" NOT NULL DEFAULT 'NONE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seats_pkey" PRIMARY KEY ("seat_id")
);

-- CreateTable
CREATE TABLE "separated_groups" (
    "rule_id" SERIAL NOT NULL,
    "plan_id" INTEGER NOT NULL,
    "g1_id" TEXT NOT NULL,
    "g2_id" TEXT NOT NULL,
    "separation_scope" "SeparationScope" NOT NULL,
    "rule_strength" "RuleStrength" NOT NULL DEFAULT 'HARD',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "separated_groups_pkey" PRIMARY KEY ("rule_id")
);

-- CreateTable
CREATE TABLE "uploaded_files" (
    "file_id" SERIAL NOT NULL,
    "plan_id" INTEGER NOT NULL,
    "file_type" TEXT NOT NULL,
    "storage_provider" "StorageProvider" NOT NULL DEFAULT 'LOCAL',
    "storage_key" TEXT NOT NULL,
    "original_filename" TEXT NOT NULL,
    "upload_status" "UploadStatus" NOT NULL DEFAULT 'PENDING',
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "validation_summary" JSONB,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uploaded_files_pkey" PRIMARY KEY ("file_id")
);

-- CreateTable
CREATE TABLE "seat_assignments" (
    "assignment_id" SERIAL NOT NULL,
    "plan_id" INTEGER NOT NULL,
    "guest_id" INTEGER NOT NULL,
    "seat_id" INTEGER NOT NULL,
    "assignment_source" "AssignmentSource" NOT NULL DEFAULT 'AUTO',
    "is_locked" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seat_assignments_pkey" PRIMARY KEY ("assignment_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seating_plans_plan_no_key" ON "seating_plans"("plan_no");

-- CreateIndex
CREATE INDEX "guests_plan_id_idx" ON "guests"("plan_id");

-- CreateIndex
CREATE INDEX "guests_group_id_idx" ON "guests"("group_id");

-- CreateIndex
CREATE INDEX "venue_units_plan_id_idx" ON "venue_units"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "venue_units_plan_id_unit_number_key" ON "venue_units"("plan_id", "unit_number");

-- CreateIndex
CREATE INDEX "seats_unit_id_idx" ON "seats"("unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "seats_unit_id_seat_number_key" ON "seats"("unit_id", "seat_number");

-- CreateIndex
CREATE INDEX "separated_groups_plan_id_idx" ON "separated_groups"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "separated_groups_plan_id_g1_id_g2_id_key" ON "separated_groups"("plan_id", "g1_id", "g2_id");

-- CreateIndex
CREATE INDEX "uploaded_files_plan_id_idx" ON "uploaded_files"("plan_id");

-- CreateIndex
CREATE INDEX "seat_assignments_plan_id_idx" ON "seat_assignments"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "seat_assignments_guest_id_key" ON "seat_assignments"("guest_id");

-- CreateIndex
CREATE UNIQUE INDEX "seat_assignments_seat_id_key" ON "seat_assignments"("seat_id");

-- AddForeignKey
ALTER TABLE "guests" ADD CONSTRAINT "guests_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "seating_plans"("plan_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venue_units" ADD CONSTRAINT "venue_units_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "seating_plans"("plan_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seats" ADD CONSTRAINT "seats_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "venue_units"("unit_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "separated_groups" ADD CONSTRAINT "separated_groups_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "seating_plans"("plan_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uploaded_files" ADD CONSTRAINT "uploaded_files_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "seating_plans"("plan_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_assignments" ADD CONSTRAINT "seat_assignments_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "seating_plans"("plan_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_assignments" ADD CONSTRAINT "seat_assignments_guest_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("guest_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_assignments" ADD CONSTRAINT "seat_assignments_seat_id_fkey" FOREIGN KEY ("seat_id") REFERENCES "seats"("seat_id") ON DELETE CASCADE ON UPDATE CASCADE;
