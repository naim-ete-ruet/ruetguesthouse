import { supabase } from '../config/supabaseClient';
import { apiFetch } from '../config/api';

const COMPLAINT_DELETIONS_KEY = 'ruet_complaint_portal_deletions';
const missingTableCache = {};
const missingExtColsCache = {};

const isTableMarkedMissing = (tbl) => {
  const ts = missingTableCache[tbl];
  return ts && Date.now() - ts < 60000;
};

const markTableMissing = (tbl) => {
  missingTableCache[tbl] = Date.now();
};

export const normalizeComplaintStatus = (status) => {
  const s = String(status || 'Open').trim().toUpperCase().replace(/\s+/g, '_');
  if (s === 'IN_PROGRESS' || s === 'INPROGRESS') return 'In Progress';
  if (s === 'RESOLVED') return 'Resolved';
  if (s === 'CLOSED') return 'Closed';
  return 'Open';
};

const isMissingTableError = (error) => {
  if (!error) return false;
  const msg = String(error.message || '').toLowerCase();
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table')
  );
};

const isMissingColumnError = (error) => {
  if (!error) return false;
  const msg = String(error.message || '').toLowerCase();
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    msg.includes('column') ||
    msg.includes('schema cache')
  );
};

const getCachedComplaintDeletions = () => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(COMPLAINT_DELETIONS_KEY) : null;
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return { student: {}, teacher: {}, admin: [] };
};

const setCachedComplaintDeletions = (deletions) => {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(COMPLAINT_DELETIONS_KEY, JSON.stringify(deletions));
    }
  } catch (e) {}
};

const fetchBackendComplaintDeletions = async () => {
  try {
    const res = await apiFetch('/api/complaints/portal-deletions', {
      signal: AbortSignal.timeout(2500)
    });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data === 'object') {
        const local = getCachedComplaintDeletions();
        const merged = {
          admin: Array.from(new Set([...(local.admin || []), ...(data.admin || [])])),
          student: { ...(data.student || {}) },
          teacher: { ...(data.teacher || {}) }
        };
        ['student', 'teacher'].forEach((role) => {
          if (local[role]) {
            Object.keys(local[role]).forEach((uid) => {
              merged[role][uid] = Array.from(new Set([...(merged[role][uid] || []), ...(local[role][uid] || [])]));
            });
          }
        });
        setCachedComplaintDeletions(merged);
        return merged;
      }
    }
  } catch (e) {}
  return getCachedComplaintDeletions();
};

const dispatchComplaintEvents = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('complaintsChanged'));
    window.dispatchEvent(new CustomEvent('indicatorsChanged'));
  }
};

const mapComplaint = (c) => ({
  id: c.id,
  userId: c.user_id,
  userName: c.user_name || '',
  userRole: c.user_role || '',
  userEmail: c.user_email || '',
  userMobile: c.user_mobile || '',
  bookingId: c.booking_id || '',
  roomNumber: c.room_number || '',
  category: c.category || c.subject || 'Complaint',
  subject: c.subject || c.category || 'Complaint',
  description: c.description || '',
  status: normalizeComplaintStatus(c.status),
  priority: c.priority || 'Normal',
  adminReply: c.admin_reply || '',
  resolvedAt: c.resolved_at || null,
  createdAt: c.created_at,
  updatedAt: c.updated_at || c.created_at
});

/**
 * Enrich any complaint rows that lack user/room fields by looking up `users` and `bookings`,
 * and backfill those columns in Supabase tables when available.
 */
async function enrichComplaintsIfNeeded(rows, tableToBackfill = null) {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const needsEnrichment = rows.filter(
    (r) => !r.user_name || !r.user_role || !r.user_email || (!r.room_number && r.booking_id && r.booking_id !== 'GENERAL')
  );

  if (needsEnrichment.length === 0) {
    return rows.map(mapComplaint);
  }

  const userIds = Array.from(new Set(needsEnrichment.map((r) => r.user_id).filter(Boolean)));
  const bookingIds = Array.from(
    new Set(needsEnrichment.map((r) => r.booking_id).filter((id) => id && id !== 'GENERAL'))
  );

  const usersMap = {};
  const bookingsMap = {};

  try {
    if (userIds.length > 0) {
      const { data: usersData } = await supabase
        .from('users')
        .select('id, name, role, email, mobile')
        .in('id', userIds);
      (usersData || []).forEach((u) => {
        usersMap[u.id] = u;
      });
    }
  } catch (e) {}

  try {
    if (bookingIds.length > 0) {
      const { data: bookingsData } = await supabase
        .from('bookings')
        .select('id, assigned_room, applicant_name, mobile_number, is_teacher_booking')
        .in('id', bookingIds);
      (bookingsData || []).forEach((b) => {
        bookingsMap[b.id] = b;
      });
    }
  } catch (e) {}

  const enriched = [];
  for (const row of rows) {
    const u = row.user_id ? usersMap[row.user_id] : null;
    const b = row.booking_id ? bookingsMap[row.booking_id] : null;

    const mergedRow = {
      ...row,
      user_name: row.user_name || u?.name || b?.applicant_name || 'Guest User',
      user_role: row.user_role || u?.role || (b?.is_teacher_booking ? 'teacher' : 'student'),
      user_email: row.user_email || u?.email || '',
      user_mobile: row.user_mobile || u?.mobile || b?.mobile_number || '',
      room_number: row.room_number || b?.assigned_room || '',
      subject: row.subject || row.category || 'Complaint'
    };

    // Opportunistic backfill in DB only if the table already has those columns in its schema
    const hasExtendedSchema = Object.prototype.hasOwnProperty.call(row, 'user_name');
    const changed =
      mergedRow.user_name !== (row.user_name || '') ||
      mergedRow.user_role !== (row.user_role || '') ||
      mergedRow.user_email !== (row.user_email || '') ||
      mergedRow.room_number !== (row.room_number || '');

    if (changed && tableToBackfill && hasExtendedSchema && !missingExtColsCache[tableToBackfill]) {
      supabase
        .from(tableToBackfill)
        .update({
          user_name: mergedRow.user_name,
          user_role: mergedRow.user_role,
          user_email: mergedRow.user_email,
          user_mobile: mergedRow.user_mobile,
          room_number: mergedRow.room_number,
          subject: mergedRow.subject
        })
        .eq('id', row.id)
        .then(({ error: upErr }) => {
          if (upErr && isMissingColumnError(upErr)) {
            missingExtColsCache[tableToBackfill] = true;
          }
        })
        .catch(() => {});
    }

    enriched.push(mapComplaint(mergedRow));
  }

  return enriched;
}

/**
 * Strip extended columns when falling back to an older `complaints` table schema.
 */
function stripToCoreComplaintColumns(payload) {
  const core = {
    id: payload.id,
    user_id: payload.user_id,
    booking_id: payload.booking_id,
    category: payload.category,
    description: payload.description,
    status: payload.status,
    priority: payload.priority,
    admin_reply: payload.admin_reply,
    created_at: payload.created_at,
    updated_at: payload.updated_at
  };
  Object.keys(core).forEach((k) => {
    if (core[k] === undefined) delete core[k];
  });
  return core;
}

export const complaintService = {
  async getAllComplaints() {
    // 1. Primary: Read from dedicated `admin_complaints` table
    if (!isTableMarkedMissing('admin_complaints')) {
      const { data: adminData, error: adminErr } = await supabase
        .from('admin_complaints')
        .select('*')
        .order('created_at', { ascending: false });

      if (!adminErr && Array.isArray(adminData)) {
        return await enrichComplaintsIfNeeded(adminData, 'admin_complaints');
      }

      if (adminErr && isMissingTableError(adminErr)) {
        markTableMissing('admin_complaints');
      } else if (adminErr) {
        console.error('Error fetching admin_complaints:', adminErr);
        throw new Error('Failed to fetch all complaints');
      }
    }

    // 2. Fallback: `complaints` master table (if 3-table SQL migration hasn't run yet)
    const { data, error } = await supabase
      .from('complaints')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.error(error);
      throw new Error('Failed to fetch all complaints');
    }

    const deletions = await fetchBackendComplaintDeletions();
    const visible = (data || []).filter(
      (c) => c.deleted_by_admin !== true && !(deletions.admin || []).includes(c.id)
    );

    return await enrichComplaintsIfNeeded(visible, 'complaints');
  },

  async getComplaintsByUser(userId, userRole = 'student') {
    if (!userId) return [];

    const portalTable = userRole === 'teacher' ? 'teacher_complaints' : 'guest_complaints';

    // 1. Primary: Read from portal-specific table (`guest_complaints` or `teacher_complaints`)
    if (!isTableMarkedMissing(portalTable)) {
      const { data: portalData, error: portalErr } = await supabase
        .from(portalTable)
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (!portalErr && Array.isArray(portalData)) {
        return await enrichComplaintsIfNeeded(portalData, portalTable);
      }

      if (portalErr && isMissingTableError(portalErr)) {
        markTableMissing(portalTable);
      } else if (portalErr) {
        console.error(`Error fetching ${portalTable}:`, portalErr);
        throw new Error('Failed to fetch user complaints');
      }
    }

    // 2. Fallback: `complaints` master table filtered by per-user/portal deletion flags
    const { data, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error(error);
      throw new Error('Failed to fetch user complaints');
    }

    const deletions = await fetchBackendComplaintDeletions();
    const roleKey = userRole === 'teacher' ? 'teacher' : 'student';
    const deletedIds = (deletions[roleKey] && deletions[roleKey][userId]) || [];

    const visible = (data || []).filter(
      (c) => c.deleted_by_user !== true && !deletedIds.includes(c.id)
    );

    return await enrichComplaintsIfNeeded(visible, 'complaints');
  },

  async submitComplaint(complaintData) {
    let userName = complaintData.userName || '';
    let userRole = complaintData.userRole || 'student';
    let userEmail = complaintData.userEmail || '';
    let userMobile = complaintData.userMobile || '';
    let roomNumber = complaintData.roomNumber || '';

    // Ensure complete user & booking info is fetched from other tables and stored in complaint tables
    if (complaintData.userId && (!userName || !userEmail || !userRole)) {
      try {
        const { data: u } = await supabase
          .from('users')
          .select('name, role, email, mobile')
          .eq('id', complaintData.userId)
          .maybeSingle();
        if (u) {
          userName = userName || u.name;
          userRole = userRole || u.role;
          userEmail = userEmail || u.email;
          userMobile = userMobile || u.mobile;
        }
      } catch (e) {}
    }

    if (complaintData.bookingId && complaintData.bookingId !== 'GENERAL' && !roomNumber) {
      try {
        const { data: b } = await supabase
          .from('bookings')
          .select('assigned_room, applicant_name, mobile_number')
          .eq('id', complaintData.bookingId)
          .maybeSingle();
        if (b) {
          roomNumber = roomNumber || b.assigned_room || '';
          userName = userName || b.applicant_name || '';
          userMobile = userMobile || b.mobile_number || '';
        }
      } catch (e) {}
    }

    const nowIso = new Date().toISOString();
    const subjectText = complaintData.subject || complaintData.category || 'General Complaint';

    const fullRecord = {
      id: `COMP-${Date.now().toString().slice(-6)}`,
      user_id: complaintData.userId,
      user_name: userName || 'Guest User',
      user_role: userRole || 'student',
      user_email: userEmail || '',
      user_mobile: userMobile || '',
      booking_id: complaintData.bookingId || 'GENERAL',
      room_number: roomNumber || 'N/A',
      subject: subjectText,
      category: subjectText,
      description: complaintData.description,
      status: 'Open',
      priority: complaintData.priority || 'Normal',
      admin_reply: null,
      created_at: nowIso,
      updated_at: nowIso
    };

    const userPortalTable = userRole === 'teacher' ? 'teacher_complaints' : 'guest_complaints';
    let savedRow = null;

    // 1. Insert into user's portal complaint table (`guest_complaints` or `teacher_complaints`)
    if (!isTableMarkedMissing(userPortalTable)) {
      const { data: userInserted, error: userPortalErr } = await supabase
        .from(userPortalTable)
        .insert(fullRecord)
        .select()
        .maybeSingle();

      if (!userPortalErr && userInserted) {
        savedRow = userInserted;
      } else if (userPortalErr && isMissingTableError(userPortalErr)) {
        markTableMissing(userPortalTable);
      } else if (userPortalErr) {
        console.warn(`Insert into ${userPortalTable} notice:`, userPortalErr.message);
      }
    }

    // 2. Insert into `admin_complaints` table
    if (!isTableMarkedMissing('admin_complaints')) {
      const { data: adminInserted, error: adminPortalErr } = await supabase
        .from('admin_complaints')
        .insert(fullRecord)
        .select()
        .maybeSingle();

      if (!adminPortalErr && adminInserted) {
        savedRow = savedRow || adminInserted;
      } else if (adminPortalErr && isMissingTableError(adminPortalErr)) {
        markTableMissing('admin_complaints');
      } else if (adminPortalErr) {
        console.warn('Insert into admin_complaints notice:', adminPortalErr.message);
      }
    }

    // 3. Also insert/sync into master `complaints` table (with fallback if columns aren't migrated yet)
    if (!missingExtColsCache.complaints) {
      const { data: masterInserted, error: masterErr } = await supabase
        .from('complaints')
        .insert(fullRecord)
        .select()
        .maybeSingle();

      if (!masterErr && masterInserted) {
        savedRow = savedRow || masterInserted;
      } else if (masterErr && isMissingColumnError(masterErr)) {
        missingExtColsCache.complaints = true;
      } else if (masterErr && !savedRow) {
        console.error(masterErr);
        throw new Error('Failed to submit complaint');
      }
    }

    if (missingExtColsCache.complaints) {
      const { data: coreInserted, error: coreErr } = await supabase
        .from('complaints')
        .insert(stripToCoreComplaintColumns(fullRecord))
        .select()
        .maybeSingle();
      if (coreErr && !savedRow) {
        console.error(coreErr);
        throw new Error('Failed to submit complaint');
      }
      savedRow = savedRow || coreInserted || fullRecord;
    }

    savedRow = savedRow || fullRecord;

    // Notifications (correct portal link for student vs teacher)
    const userPortalLink = userRole === 'teacher' ? '/teacher/complaints' : '/student/complaints';
    try {
      const { notificationService } = await import('./notificationService');
      await notificationService.createNotification({
        userId: complaintData.userId,
        type: 'info',
        title: 'Complaint Submitted',
        message: `Your complaint #${fullRecord.id} (${subjectText}) has been submitted and is under review.`,
        link: userPortalLink
      });

      await notificationService.notifyAdmin({
        type: 'warning',
        title: 'New Complaint Received',
        message: `New complaint #${fullRecord.id} from ${fullRecord.user_name} (${fullRecord.user_role}): ${subjectText}.`,
        link: '/admin/complaints'
      });
    } catch (e) {}

    dispatchComplaintEvents();
    return mapComplaint({ ...fullRecord, ...savedRow });
  },

  async updateComplaintStatus(complaintId, status, adminReply = '', currentComplaint = null) {
    const normalizedStatus = normalizeComplaintStatus(status);
    const nowIso = new Date().toISOString();

    const updatePayload = {
      status: normalizedStatus,
      updated_at: nowIso
    };

    if (adminReply !== undefined && adminReply !== null && String(adminReply).trim() !== '') {
      updatePayload.admin_reply = String(adminReply).trim();
    }

    if (normalizedStatus === 'Resolved') {
      updatePayload.resolved_at = nowIso;
    }

    let updatedRow = null;

    // Update across all applicable complaint tables (skipping tables that don't exist or where user already removed their copy)
    const tablesToUpdate = ['admin_complaints', 'guest_complaints', 'teacher_complaints', 'complaints'];

    for (const tbl of tablesToUpdate) {
      if (isTableMarkedMissing(tbl)) continue;

      let payloadForTable = updatePayload;
      if (missingExtColsCache[tbl]) {
        payloadForTable = { status: normalizedStatus, updated_at: nowIso };
        if (updatePayload.admin_reply !== undefined) {
          payloadForTable.admin_reply = updatePayload.admin_reply;
        }
      }

      let { data, error } = await supabase
        .from(tbl)
        .update(payloadForTable)
        .eq('id', complaintId)
        .select()
        .maybeSingle();

      if (error && isMissingColumnError(error)) {
        missingExtColsCache[tbl] = true;
        const coreUpdate = {
          status: normalizedStatus,
          updated_at: nowIso
        };
        if (updatePayload.admin_reply !== undefined) {
          coreUpdate.admin_reply = updatePayload.admin_reply;
        }
        const retry = await supabase
          .from(tbl)
          .update(coreUpdate)
          .eq('id', complaintId)
          .select()
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (error && isMissingTableError(error)) {
        markTableMissing(tbl);
      } else if (error) {
        console.warn(`Update notice on ${tbl}:`, error.message);
      }
      if (data && !updatedRow) {
        updatedRow = data;
      }
    }

    if (!updatedRow) {
      throw new Error('Failed to update complaint status in database');
    }

    const mappedUpdated = mapComplaint(updatedRow);
    // Merge enriched fields carefully so blank fields from un-migrated tables never erase existing details
    const mergedComplaint = {
      ...(currentComplaint || {}),
      ...mappedUpdated,
      userName: mappedUpdated.userName || currentComplaint?.userName || '',
      userRole: mappedUpdated.userRole || currentComplaint?.userRole || '',
      userEmail: mappedUpdated.userEmail || currentComplaint?.userEmail || '',
      userMobile: mappedUpdated.userMobile || currentComplaint?.userMobile || '',
      roomNumber: mappedUpdated.roomNumber || currentComplaint?.roomNumber || '',
      bookingId: mappedUpdated.bookingId || currentComplaint?.bookingId || '',
      subject: mappedUpdated.subject || currentComplaint?.subject || 'Complaint',
      status: normalizedStatus,
      adminReply: updatePayload.admin_reply ?? mappedUpdated.adminReply ?? currentComplaint?.adminReply ?? '',
      resolvedAt: updatePayload.resolved_at || mappedUpdated.resolvedAt || currentComplaint?.resolvedAt || null
    };

    // Ensure user email/name/role are resolved if still missing
    if (mergedComplaint.userId && (!mergedComplaint.userEmail || !mergedComplaint.userName || !mergedComplaint.userRole)) {
      try {
        const { data: u } = await supabase
          .from('users')
          .select('name, role, email, mobile')
          .eq('id', mergedComplaint.userId)
          .maybeSingle();
        if (u) {
          mergedComplaint.userEmail = mergedComplaint.userEmail || u.email;
          mergedComplaint.userName = mergedComplaint.userName || u.name;
          mergedComplaint.userRole = mergedComplaint.userRole || u.role;
          mergedComplaint.userMobile = mergedComplaint.userMobile || u.mobile;
        }
      } catch (e) {}
    }

    const userPortalLink = mergedComplaint.userRole === 'teacher' ? '/teacher/complaints' : '/student/complaints';

    // 1. Send Website Notification to complainant
    try {
      if (mergedComplaint.userId) {
        const { notificationService } = await import('./notificationService');
        const isResolved = normalizedStatus === 'Resolved';
        const notifTitle = isResolved ? 'Complaint Resolved' : `Complaint ${normalizedStatus}`;
        const replySnippet = mergedComplaint.adminReply ? ` Admin Response: "${mergedComplaint.adminReply}"` : '';
        const notifMessage = isResolved
          ? `Your complaint #${complaintId} (${mergedComplaint.subject}) has been resolved.${replySnippet}`
          : `Your complaint #${complaintId} (${mergedComplaint.subject}) is now "${normalizedStatus}".`;

        await notificationService.createNotification({
          userId: mergedComplaint.userId,
          type: isResolved ? 'success' : 'info',
          title: notifTitle,
          message: notifMessage,
          link: userPortalLink
        });
      }
    } catch (e) {
      console.warn('Notification error on complaint status update:', e);
    }

    // 2. When Resolved, send Resolution Email via localhost backend API
    let emailDispatched = false;
    if (normalizedStatus === 'Resolved') {
      try {
        const res = await apiFetch('/api/email/complaint-resolved', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            complaintId: mergedComplaint.id,
            userId: mergedComplaint.userId,
            userName: mergedComplaint.userName,
            userEmail: mergedComplaint.userEmail,
            userRole: mergedComplaint.userRole,
            bookingId: mergedComplaint.bookingId,
            roomNumber: mergedComplaint.roomNumber,
            subject: mergedComplaint.subject,
            description: mergedComplaint.description,
            adminReply: mergedComplaint.adminReply,
            resolvedAt: mergedComplaint.resolvedAt
          })
        });
        emailDispatched = res.ok;
      } catch (emailErr) {
        console.warn('Resolve email dispatch error:', emailErr);
      }
    }

    dispatchComplaintEvents();
    return { ...mergedComplaint, emailDispatched };
  },

  /**
   * Remove a complaint strictly from the caller's own panel (Guest, Teacher, or Admin).
   * Deleting from one portal NEVER removes it from other portals.
   */
  async deleteComplaintForPortal(complaintId, portalRole = 'student', userId = null) {
    if (!complaintId) return { success: false };

    const normalizedPortal = portalRole === 'admin' ? 'admin' : portalRole === 'teacher' ? 'teacher' : 'student';
    const targetTable =
      normalizedPortal === 'admin'
        ? 'admin_complaints'
        : normalizedPortal === 'teacher'
          ? 'teacher_complaints'
          : 'guest_complaints';

    // 1. Delete from the specific portal's dedicated table (`guest_complaints`, `teacher_complaints`, or `admin_complaints`)
    let deletedFromPortalTable = false;
    if (!isTableMarkedMissing(targetTable)) {
      try {
        const { error } = await supabase.from(targetTable).delete().eq('id', complaintId);
        if (!error) {
          deletedFromPortalTable = true;
        } else if (isMissingTableError(error)) {
          markTableMissing(targetTable);
        } else {
          console.warn(`Failed to delete from ${targetTable}:`, error.message);
        }
      } catch (e) {}
    }

    // 2. Also update soft-delete flag on master `complaints` table (without deleting row for other portals!)
    if (!missingExtColsCache.complaints) {
      try {
        const patch =
          normalizedPortal === 'admin' ? { deleted_by_admin: true } : { deleted_by_user: true };
        const { error: flagErr } = await supabase.from('complaints').update(patch).eq('id', complaintId);
        if (flagErr && isMissingColumnError(flagErr)) {
          missingExtColsCache.complaints = true;
        } else if (flagErr && !isMissingTableError(flagErr)) {
          console.warn('Soft-delete flag update notice:', flagErr.message);
        }
      } catch (e) {}
    }

    // 3. Persist per-panel deletion in localStorage + local backend fallback (covers pre-migration state)
    const deletions = getCachedComplaintDeletions();
    if (normalizedPortal === 'admin') {
      if (!Array.isArray(deletions.admin)) deletions.admin = [];
      if (!deletions.admin.includes(complaintId)) deletions.admin.push(complaintId);
    } else {
      if (!deletions[normalizedPortal] || typeof deletions[normalizedPortal] !== 'object') {
        deletions[normalizedPortal] = {};
      }
      const key = userId || 'default';
      if (!Array.isArray(deletions[normalizedPortal][key])) deletions[normalizedPortal][key] = [];
      if (!deletions[normalizedPortal][key].includes(complaintId)) {
        deletions[normalizedPortal][key].push(complaintId);
      }
    }
    setCachedComplaintDeletions(deletions);

    try {
      await apiFetch('/api/complaints/portal-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          complaintId,
          portal: normalizedPortal,
          userId
        })
      });
    } catch (e) {}

    dispatchComplaintEvents();
    return { success: true, deletedFromPortalTable };
  }
};
