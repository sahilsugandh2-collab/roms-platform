-- Allow tasks to be cancelled (cancelling an in-flight task must be distinct from a verification rejection)
ALTER TYPE "TaskStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
