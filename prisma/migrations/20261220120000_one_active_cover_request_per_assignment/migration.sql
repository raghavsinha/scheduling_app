-- At most one unresolved (OPEN / PENDING_USER / DECLINED) cover request per assignment.
-- Fails if duplicates already exist; resolve them (e.g. mark extras CANCELLED) before applying.
CREATE UNIQUE INDEX "cover_requests_one_active_per_assignment" ON "cover_requests"("shift_assignment_id") WHERE (status IN ('OPEN', 'PENDING_USER', 'DECLINED'));
