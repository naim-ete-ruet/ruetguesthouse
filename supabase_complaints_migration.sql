-- ==============================================================================
-- RUET GUEST HOUSE - COMPLAINTS SYSTEM MIGRATION (3-PORTAL ARCHITECTURE)
-- ==============================================================================
-- Safe, non-destructive migration for Supabase PostgreSQL (SQL Editor).
-- Does NOT drop users, rooms, bookings, meals, notifications, or payments.
--
-- What this script does:
-- 1. Adds enriched columns (user_name, user_role, user_email, user_mobile,
--    room_number, subject, resolved_at, deleted_by_user, deleted_by_admin)
--    to public.complaints and backfills them from users & bookings.
-- 2. Creates 3 independent portal complaint tables:
--      - public.guest_complaints   (Guest / Student panel)
--      - public.teacher_complaints (Teacher panel)
--      - public.admin_complaints   (Admin panel)
--    so deleting/removing a complaint in one panel only removes it from that panel.
-- 3. Copies/synchronizes existing complaints (with user & room info) into all
--    corresponding tables and configures RLS policies for anon & authenticated.
-- ==============================================================================

-- 1. Enrich existing public.complaints table with columns from users & bookings
ALTER TABLE public.complaints
    ADD COLUMN IF NOT EXISTS user_name TEXT,
    ADD COLUMN IF NOT EXISTS user_role TEXT,
    ADD COLUMN IF NOT EXISTS user_email TEXT,
    ADD COLUMN IF NOT EXISTS user_mobile TEXT,
    ADD COLUMN IF NOT EXISTS room_number TEXT,
    ADD COLUMN IF NOT EXISTS subject TEXT,
    ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deleted_by_user BOOLEAN DEFAULT false,
    ADD COLUMN IF NOT EXISTS deleted_by_admin BOOLEAN DEFAULT false;

-- Backfill existing rows in public.complaints from public.users and public.bookings
UPDATE public.complaints c
SET
    user_name = COALESCE(NULLIF(c.user_name, ''), u.name, b.applicant_name, 'Guest User'),
    user_role = COALESCE(NULLIF(c.user_role, ''), u.role, CASE WHEN b.is_teacher_booking THEN 'teacher' ELSE 'student' END, 'student'),
    user_email = COALESCE(NULLIF(c.user_email, ''), u.email),
    user_mobile = COALESCE(NULLIF(c.user_mobile, ''), u.mobile, b.mobile_number),
    room_number = COALESCE(NULLIF(c.room_number, ''), b.assigned_room, 'N/A'),
    subject = COALESCE(NULLIF(c.subject, ''), c.category, 'Complaint')
FROM public.users u
LEFT JOIN public.bookings b ON b.user_id = u.id
WHERE c.user_id = u.id
  AND (c.booking_id IS NULL OR c.booking_id = b.id OR NOT EXISTS (SELECT 1 FROM public.bookings b2 WHERE b2.id = c.booking_id));

-- Direct booking room backfill if booking_id matches exactly
UPDATE public.complaints c
SET
    room_number = COALESCE(NULLIF(b.assigned_room, ''), c.room_number, 'N/A'),
    user_name = COALESCE(NULLIF(c.user_name, ''), b.applicant_name),
    user_mobile = COALESCE(NULLIF(c.user_mobile, ''), b.mobile_number)
FROM public.bookings b
WHERE c.booking_id = b.id;

-- Direct user backfill for any rows still missing user fields
UPDATE public.complaints c
SET
    user_name = COALESCE(NULLIF(c.user_name, ''), u.name),
    user_role = COALESCE(NULLIF(c.user_role, ''), u.role),
    user_email = COALESCE(NULLIF(c.user_email, ''), u.email),
    user_mobile = COALESCE(NULLIF(c.user_mobile, ''), u.mobile),
    subject = COALESCE(NULLIF(c.subject, ''), c.category)
FROM public.users u
WHERE c.user_id = u.id;

-- 2. Create 3 Separate Complaint Tables for Guest, Teacher, and Admin Panels

-- Table A: GUEST_COMPLAINTS (Guest / Student Portal)
CREATE TABLE IF NOT EXISTS public.guest_complaints (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    user_name TEXT,
    user_role TEXT DEFAULT 'student',
    user_email TEXT,
    user_mobile TEXT,
    booking_id TEXT,
    room_number TEXT,
    subject TEXT,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT DEFAULT 'Open' CHECK (status IN ('Open', 'In Progress', 'Resolved', 'Closed')),
    priority TEXT DEFAULT 'Normal' CHECK (priority IN ('Low', 'Normal', 'High', 'Urgent')),
    admin_reply TEXT,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Table B: TEACHER_COMPLAINTS (Teacher Portal)
CREATE TABLE IF NOT EXISTS public.teacher_complaints (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    user_name TEXT,
    user_role TEXT DEFAULT 'teacher',
    user_email TEXT,
    user_mobile TEXT,
    booking_id TEXT,
    room_number TEXT,
    subject TEXT,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT DEFAULT 'Open' CHECK (status IN ('Open', 'In Progress', 'Resolved', 'Closed')),
    priority TEXT DEFAULT 'Normal' CHECK (priority IN ('Low', 'Normal', 'High', 'Urgent')),
    admin_reply TEXT,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Table C: ADMIN_COMPLAINTS (Admin Portal - holds all complaints independently)
CREATE TABLE IF NOT EXISTS public.admin_complaints (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    user_name TEXT,
    user_role TEXT,
    user_email TEXT,
    user_mobile TEXT,
    booking_id TEXT,
    room_number TEXT,
    subject TEXT,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT DEFAULT 'Open' CHECK (status IN ('Open', 'In Progress', 'Resolved', 'Closed')),
    priority TEXT DEFAULT 'Normal' CHECK (priority IN ('Low', 'Normal', 'High', 'Urgent')),
    admin_reply TEXT,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Indexes for fast queries
CREATE INDEX IF NOT EXISTS idx_guest_complaints_user_id ON public.guest_complaints(user_id);
CREATE INDEX IF NOT EXISTS idx_guest_complaints_created_at ON public.guest_complaints(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_teacher_complaints_user_id ON public.teacher_complaints(user_id);
CREATE INDEX IF NOT EXISTS idx_teacher_complaints_created_at ON public.teacher_complaints(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_complaints_status ON public.admin_complaints(status);
CREATE INDEX IF NOT EXISTS idx_admin_complaints_created_at ON public.admin_complaints(created_at DESC);

-- 4. Enable Row-Level Security & Policies
ALTER TABLE public.guest_complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_complaints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all operations on guest_complaints" ON public.guest_complaints;
DROP POLICY IF EXISTS "Allow all operations on teacher_complaints" ON public.teacher_complaints;
DROP POLICY IF EXISTS "Allow all operations on admin_complaints" ON public.admin_complaints;

CREATE POLICY "Allow all operations on guest_complaints"
ON public.guest_complaints FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

CREATE POLICY "Allow all operations on teacher_complaints"
ON public.teacher_complaints FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

CREATE POLICY "Allow all operations on admin_complaints"
ON public.admin_complaints FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- 5. Sync existing complaints into the 3 portal tables
INSERT INTO public.admin_complaints (
    id, user_id, user_name, user_role, user_email, user_mobile,
    booking_id, room_number, subject, category, description,
    status, priority, admin_reply, resolved_at, created_at, updated_at
)
SELECT
    id, user_id, user_name, user_role, user_email, user_mobile,
    booking_id, room_number, COALESCE(subject, category), category, description,
    status, priority, admin_reply, resolved_at, created_at, updated_at
FROM public.complaints
WHERE COALESCE(deleted_by_admin, false) = false
ON CONFLICT (id) DO UPDATE SET
    user_name = EXCLUDED.user_name,
    user_role = EXCLUDED.user_role,
    user_email = EXCLUDED.user_email,
    user_mobile = EXCLUDED.user_mobile,
    room_number = EXCLUDED.room_number,
    subject = EXCLUDED.subject,
    status = EXCLUDED.status,
    admin_reply = EXCLUDED.admin_reply,
    resolved_at = EXCLUDED.resolved_at,
    updated_at = EXCLUDED.updated_at;

INSERT INTO public.guest_complaints (
    id, user_id, user_name, user_role, user_email, user_mobile,
    booking_id, room_number, subject, category, description,
    status, priority, admin_reply, resolved_at, created_at, updated_at
)
SELECT
    id, user_id, user_name, COALESCE(user_role, 'student'), user_email, user_mobile,
    booking_id, room_number, COALESCE(subject, category), category, description,
    status, priority, admin_reply, resolved_at, created_at, updated_at
FROM public.complaints
WHERE COALESCE(user_role, 'student') <> 'teacher'
  AND COALESCE(deleted_by_user, false) = false
ON CONFLICT (id) DO UPDATE SET
    user_name = EXCLUDED.user_name,
    user_role = EXCLUDED.user_role,
    user_email = EXCLUDED.user_email,
    user_mobile = EXCLUDED.user_mobile,
    room_number = EXCLUDED.room_number,
    subject = EXCLUDED.subject,
    status = EXCLUDED.status,
    admin_reply = EXCLUDED.admin_reply,
    resolved_at = EXCLUDED.resolved_at,
    updated_at = EXCLUDED.updated_at;

INSERT INTO public.teacher_complaints (
    id, user_id, user_name, user_role, user_email, user_mobile,
    booking_id, room_number, subject, category, description,
    status, priority, admin_reply, resolved_at, created_at, updated_at
)
SELECT
    id, user_id, user_name, user_role, user_email, user_mobile,
    booking_id, room_number, COALESCE(subject, category), category, description,
    status, priority, admin_reply, resolved_at, created_at, updated_at
FROM public.complaints
WHERE user_role = 'teacher'
  AND COALESCE(deleted_by_user, false) = false
ON CONFLICT (id) DO UPDATE SET
    user_name = EXCLUDED.user_name,
    user_role = EXCLUDED.user_role,
    user_email = EXCLUDED.user_email,
    user_mobile = EXCLUDED.user_mobile,
    room_number = EXCLUDED.room_number,
    subject = EXCLUDED.subject,
    status = EXCLUDED.status,
    admin_reply = EXCLUDED.admin_reply,
    resolved_at = EXCLUDED.resolved_at,
    updated_at = EXCLUDED.updated_at;

-- Verify tables
SELECT tablename, rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN ('complaints', 'guest_complaints', 'teacher_complaints', 'admin_complaints')
ORDER BY tablename;
