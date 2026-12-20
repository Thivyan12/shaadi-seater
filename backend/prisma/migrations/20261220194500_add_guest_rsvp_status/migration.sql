-- CreateEnum
CREATE TYPE "RsvpStatus" AS ENUM ('ACCEPTED', 'DECLINED', 'PENDING');

-- AlterTable
ALTER TABLE "guests" ADD COLUMN "rsvp_status" "RsvpStatus" NOT NULL DEFAULT 'ACCEPTED';
