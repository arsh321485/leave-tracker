-- AlterEnum: First half (10am–2pm) / Second half (2pm–6pm)
ALTER TYPE "LeaveDuration" ADD VALUE IF NOT EXISTS 'FIRST_HALF';
ALTER TYPE "LeaveDuration" ADD VALUE IF NOT EXISTS 'SECOND_HALF';
