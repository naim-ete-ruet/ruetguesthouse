import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { complaintService, normalizeComplaintStatus } from '../../services/complaintService';
import {
  Search,
  Filter,
  SlidersHorizontal,
  CheckCircle,
  Clock,
  Trash2,
  RefreshCw,
  AlertCircle,
  X
} from 'lucide-react';

export default function ManageComplaints() {
  const [complaints, setComplaints] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [filter, setFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [replyText, setReplyText] = useState('');
  const [replyError, setReplyError] = useState('');
  const [isReplying, setIsReplying] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [feedbackBanner, setFeedbackBanner] = useState(null);

  // Lock body scroll when modal is open so position never shifts
  useEffect(() => {
    if (selectedComplaint) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [selectedComplaint]);

  const fetchComplaints = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const data = await complaintService.getAllComplaints();
      setComplaints(data);
    } catch (err) {
      console.error(err);
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchComplaints();
    const handleSync = () => fetchComplaints(true);
    window.addEventListener('complaintsChanged', handleSync);
    return () => window.removeEventListener('complaintsChanged', handleSync);
  }, [fetchComplaints]);

  const openComplaintModal = (complaint) => {
    setSelectedComplaint(complaint);
    setReplyText(complaint.adminReply || '');
    setReplyError('');
  };

  const handleMarkInProgress = async () => {
    if (!selectedComplaint) return;
    setIsUpdatingStatus(true);
    setReplyError('');
    try {
      const updated = await complaintService.updateComplaintStatus(
        selectedComplaint.id,
        'In Progress',
        replyText.trim(),
        selectedComplaint
      );
      setComplaints((prev) => prev.map((c) => (c.id === selectedComplaint.id ? updated : c)));
      setSelectedComplaint(updated);
      setFeedbackBanner({
        type: 'info',
        message: `Complaint #${selectedComplaint.id} marked as "In Progress" and user notified on website.`
      });
    } catch (err) {
      console.error(err);
      setReplyError(err.message || 'Failed to update status to In Progress.');
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleReplySubmit = async (e) => {
    e.preventDefault();
    if (!selectedComplaint) return;

    const trimmedReply = replyText.trim();
    if (!trimmedReply) {
      setReplyError('Please enter a resolution message / reply before resolving.');
      return;
    }

    setIsReplying(true);
    setReplyError('');
    try {
      const updated = await complaintService.updateComplaintStatus(
        selectedComplaint.id,
        'Resolved',
        trimmedReply,
        selectedComplaint
      );
      setComplaints((prev) => prev.map((c) => (c.id === selectedComplaint.id ? updated : c)));
      setFeedbackBanner({
        type: 'success',
        message: updated.emailDispatched
          ? `Complaint #${selectedComplaint.id} resolved. Website notification & resolution email sent to ${updated.userEmail || updated.userName}.`
          : `Complaint #${selectedComplaint.id} resolved and website notification sent to ${updated.userName || 'user'}.`
      });
      setReplyText('');
      setSelectedComplaint(null);
    } catch (err) {
      console.error(err);
      setReplyError(err.message || 'Failed to resolve complaint. Please try again.');
    } finally {
      setIsReplying(false);
    }
  };

  const handleDeleteComplaint = async (complaint) => {
    if (!complaint?.id) return;
    const confirmed = window.confirm(
      `Remove complaint #${complaint.id} from the Admin panel?\n\nNote: This will only remove it from the Admin panel. The complainant will still retain their record in their portal.`
    );
    if (!confirmed) return;

    setDeletingId(complaint.id);
    try {
      await complaintService.deleteComplaintForPortal(complaint.id, 'admin', null);
      setComplaints((prev) => prev.filter((c) => c.id !== complaint.id));
      if (selectedComplaint && selectedComplaint.id === complaint.id) {
        setSelectedComplaint(null);
      }
      setFeedbackBanner({
        type: 'info',
        message: `Complaint #${complaint.id} removed from Admin panel.`
      });
    } catch (err) {
      console.error(err);
      setFeedbackBanner({
        type: 'danger',
        message: 'Failed to remove complaint from Admin panel.'
      });
    } finally {
      setDeletingId(null);
    }
  };

  const getStatusBadgeClass = (status) => {
    const norm = normalizeComplaintStatus(status);
    if (norm === 'Resolved') return 'badge-success';
    if (norm === 'In Progress') return 'badge-warning';
    return 'badge-danger';
  };

  const filteredComplaints = complaints.filter((c) => {
    const normStatus = normalizeComplaintStatus(c.status);
    if (filter !== 'ALL' && normStatus !== filter) {
      return false;
    }

    if (!searchTerm.trim()) return true;
    const q = searchTerm.toLowerCase();
    return (
      (c.id || '').toLowerCase().includes(q) ||
      (c.subject || '').toLowerCase().includes(q) ||
      (c.userName || '').toLowerCase().includes(q) ||
      (c.userRole || '').toLowerCase().includes(q) ||
      (c.bookingId || '').toLowerCase().includes(q) ||
      (c.roomNumber || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="container">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-6">
        <h1 className="text-2xl font-bold">Manage Complaints</h1>
        <span className="text-xs text-muted">
          Showing {filteredComplaints.length} of {complaints.length} complaints
        </span>
      </div>

      {feedbackBanner && (
        <div
          className="card mb-5 flex items-center justify-between gap-3 py-3 px-4"
          style={{
            borderColor:
              feedbackBanner.type === 'success'
                ? 'var(--color-success)'
                : feedbackBanner.type === 'danger'
                  ? 'var(--color-danger)'
                  : 'var(--color-primary)',
            backgroundColor:
              feedbackBanner.type === 'success'
                ? 'rgba(16, 185, 129, 0.08)'
                : feedbackBanner.type === 'danger'
                  ? 'rgba(239, 68, 68, 0.08)'
                  : 'rgba(79, 70, 229, 0.08)'
          }}
        >
          <div className="flex items-center gap-2 text-sm font-medium">
            {feedbackBanner.type === 'success' ? (
              <CheckCircle size={18} className="text-success flex-shrink-0" />
            ) : (
              <AlertCircle size={18} className="text-primary flex-shrink-0" />
            )}
            <span>{feedbackBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="p-1 text-muted hover:text-text"
            style={{ background: 'none', border: 'none', cursor: 'pointer', minWidth: '24px', minHeight: '24px' }}
            aria-label="Dismiss notification"
          >
            <X size={16} />
          </button>
        </div>
      )}

      <div className="card mb-6 flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-4">
        <div className="flex items-center gap-2 w-full sm:max-w-md">
          <Search className="text-muted flex-shrink-0" size={20} />
          <label htmlFor="admin-complaint-search" className="sr-only">
            Search complaints
          </label>
          <input
            id="admin-complaint-search"
            type="text"
            placeholder="Search by ID, Name, Role, Subject, or Room..."
            className="form-input w-full"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Filter className="text-muted flex-shrink-0" size={20} />
          <label htmlFor="admin-complaint-filter" className="sr-only">
            Filter complaints by status
          </label>
          <select
            id="admin-complaint-filter"
            className="form-select w-full sm:w-auto"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="ALL">All Complaints</option>
            <option value="Open">Open</option>
            <option value="In Progress">In Progress</option>
            <option value="Resolved">Resolved</option>
          </select>
        </div>
      </div>

      <div className="card table-responsive" style={{ overflowX: 'auto' }}>
        <table className="w-full text-left" style={{ minWidth: '720px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: '2px solid var(--color-border)' }}>
              <th className="p-2.5">ID</th>
              <th className="p-2.5">Complainant</th>
              <th className="p-2.5">Room / Booking</th>
              <th className="p-2.5">Subject</th>
              <th className="p-2.5">Status</th>
              <th className="p-2.5">Date</th>
              <th className="p-2.5 text-center">Actions</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan="7" className="text-center p-6 text-muted">
                  Loading complaints...
                </td>
              </tr>
            ) : filteredComplaints.length === 0 ? (
              <tr>
                <td colSpan="7" className="text-center p-6 text-muted">
                  No complaints found matching your criteria.
                </td>
              </tr>
            ) : (
              filteredComplaints.map((complaint) => (
                <tr key={complaint.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                  <td className="p-2.5 text-sm font-medium text-primary whitespace-nowrap">{complaint.id}</td>
                  <td className="p-2.5 text-sm">
                    <div className="font-medium">{complaint.userName || 'Guest User'}</div>
                    <div className="text-xs text-muted capitalize">
                      {complaint.userRole === 'student' ? 'Guest / Student' : complaint.userRole || 'Guest'}
                    </div>
                  </td>
                  <td className="p-2.5 text-sm">
                    <div className="whitespace-nowrap">
                      {complaint.roomNumber && complaint.roomNumber !== 'N/A'
                        ? String(complaint.roomNumber).toLowerCase().startsWith('room')
                          ? complaint.roomNumber
                          : `Room ${complaint.roomNumber}`
                        : 'N/A'}
                    </div>
                    <div className="text-xs text-muted whitespace-nowrap">{complaint.bookingId || 'GENERAL'}</div>
                  </td>
                  <td className="p-2.5 text-sm font-medium">{complaint.subject}</td>
                  <td className="p-2.5 whitespace-nowrap">
                    <span className={`badge ${getStatusBadgeClass(complaint.status)}`}>
                      {normalizeComplaintStatus(complaint.status)}
                    </span>
                  </td>
                  <td className="p-2.5 text-sm whitespace-nowrap">
                    {complaint.createdAt ? new Date(complaint.createdAt).toLocaleDateString() : 'N/A'}
                  </td>
                  <td className="p-2.5 text-center">
                    <button
                      type="button"
                      onClick={() => openComplaintModal(complaint)}
                      className="btn btn-option hover-scale"
                      style={{ minHeight: '32px' }}
                      title="View complaint options, mark in progress, resolve, or delete"
                    >
                      <SlidersHorizontal size={14} /> Option
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selectedComplaint &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              width: '100vw',
              height: '100vh',
              backgroundColor: 'rgba(0, 0, 0, 0.65)',
              backdropFilter: 'blur(3px)',
              zIndex: 99999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem',
              margin: 0
            }}
          >
            <div
              className="card animate-fade-in"
              style={{
                width: '100%',
                maxWidth: '680px',
                maxHeight: '92vh',
                overflowY: 'auto',
                borderRadius: '16px',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
                padding: '1.25rem'
              }}
            >
              {/* Header */}
              <div
                className="flex justify-between items-center mb-3 pb-2"
                style={{ borderBottom: '1px solid var(--color-border)' }}
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg sm:text-xl font-bold">
                    Complaint Details: <span className="text-primary">{selectedComplaint.id}</span>
                  </h2>
                  <span className={`badge ${getStatusBadgeClass(selectedComplaint.status)}`}>
                    {normalizeComplaintStatus(selectedComplaint.status)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedComplaint(null)}
                  className="p-1 rounded-full hover:bg-gray-100 transition"
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--color-muted)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minWidth: '28px',
                    minHeight: '28px'
                  }}
                  aria-label="Close"
                >
                  <X size={20} />
                </button>
              </div>

              {/* 2 Balanced Side-by-Side Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3 text-xs sm:text-sm">
                {/* Card 1: Complainant Details */}
                <div
                  className="p-3 rounded-lg"
                  style={{
                    backgroundColor: 'var(--color-background)',
                    border: '1px solid var(--color-border)'
                  }}
                >
                  <div className="text-xs uppercase font-bold text-muted mb-2 tracking-wider">
                    Complainant Details
                  </div>
                  <div className="grid grid-cols-2 gap-y-2 gap-x-2">
                    <div className="col-span-2">
                      <span className="text-muted block text-xs">Name:</span>{' '}
                      <strong className="text-text">{selectedComplaint.userName || 'Guest User'}</strong>
                    </div>
                    <div>
                      <span className="text-muted block text-xs">Role:</span>{' '}
                      <span className="text-text capitalize">
                        {selectedComplaint.userRole === 'student'
                          ? 'Guest / Student'
                          : selectedComplaint.userRole || 'Guest'}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted block text-xs">Room No:</span>
                      <strong className="text-primary font-bold">
                        {selectedComplaint.roomNumber && selectedComplaint.roomNumber !== 'N/A'
                          ? String(selectedComplaint.roomNumber).toLowerCase().startsWith('room')
                            ? selectedComplaint.roomNumber
                            : `Room ${selectedComplaint.roomNumber}`
                          : 'N/A'}
                      </strong>
                    </div>
                    {selectedComplaint.userEmail && (
                      <div className="col-span-2">
                        <span className="text-muted block text-xs">Email:</span>{' '}
                        <span className="text-text break-all">{selectedComplaint.userEmail}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Card 2: Complaint Info */}
                <div
                  className="p-3 rounded-lg"
                  style={{
                    backgroundColor: 'var(--color-background)',
                    border: '1px solid var(--color-border)'
                  }}
                >
                  <div className="text-xs uppercase font-bold text-muted mb-2 tracking-wider">
                    Complaint Information
                  </div>
                  <div className="grid grid-cols-2 gap-y-2 gap-x-2">
                    <div className="col-span-2">
                      <span className="text-muted block text-xs">Subject:</span>{' '}
                      <strong className="text-text">{selectedComplaint.subject}</strong>
                    </div>
                    <div>
                      <span className="text-muted block text-xs">Date:</span>{' '}
                      <span className="text-text">
                        {selectedComplaint.createdAt
                          ? new Date(selectedComplaint.createdAt).toLocaleDateString()
                          : 'N/A'}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted block text-xs">Time:</span>{' '}
                      <span className="text-text">
                        {selectedComplaint.createdAt
                          ? new Date(selectedComplaint.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit'
                            })
                          : 'N/A'}
                      </span>
                    </div>
                    <div className="col-span-2">
                      <span className="text-muted block text-xs">Booking Ref:</span>{' '}
                      <span className="text-text font-medium">{selectedComplaint.bookingId || 'GENERAL'}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Description */}
              <div
                className="p-3 rounded-lg text-xs sm:text-sm border mb-3"
                style={{ borderColor: 'var(--color-border)', backgroundColor: 'var(--color-background)' }}
              >
                <div className="text-xs uppercase font-bold text-muted mb-1.5 tracking-wider">Description</div>
                <p className="text-text whitespace-pre-wrap leading-relaxed">{selectedComplaint.description}</p>
              </div>

              {/* Admin Reply */}
              {selectedComplaint.adminReply && (
                <div
                  className="p-3 rounded-lg text-xs sm:text-sm border mb-3"
                  style={{
                    backgroundColor: 'rgba(16, 185, 129, 0.06)',
                    borderColor: 'var(--color-success)'
                  }}
                >
                  <div className="text-xs uppercase font-bold text-success mb-1.5 tracking-wider">
                    Admin Resolution / Reply
                  </div>
                  <p className="text-text whitespace-pre-wrap leading-relaxed">{selectedComplaint.adminReply}</p>
                </div>
              )}

              {/* Action Form or Footer */}
              {normalizeComplaintStatus(selectedComplaint.status) !== 'Resolved' ? (
                <form
                  onSubmit={handleReplySubmit}
                  className="pt-2"
                  style={{ borderTop: '1px solid var(--color-border)' }}
                >
                  <div className="mb-3">
                    <label htmlFor="admin-reply-input" className="block text-xs font-bold uppercase text-muted mb-1.5">
                      Reply &amp; Resolve
                    </label>
                    <textarea
                      id="admin-reply-input"
                      className="form-input text-xs sm:text-sm w-full"
                      rows="3"
                      value={replyText}
                      onChange={(e) => {
                        setReplyText(e.target.value);
                        if (replyError) setReplyError('');
                      }}
                      placeholder="Enter your resolution details or response to the complainant..."
                      style={replyError ? { borderColor: '#EF4444' } : undefined}
                    ></textarea>
                    {replyError && (
                      <p className="text-xs mt-1.5 flex items-center gap-1 font-medium" style={{ color: '#EF4444' }}>
                        <AlertCircle size={14} /> {replyError}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDeleteComplaint(selectedComplaint)}
                      disabled={deletingId === selectedComplaint.id || isReplying || isUpdatingStatus}
                      className="btn btn-danger text-xs sm:text-sm py-1.5 px-3 flex items-center justify-center gap-1"
                      style={{ minHeight: '38px' }}
                      title="Delete complaint from Admin panel only"
                    >
                      {deletingId === selectedComplaint.id ? (
                        <>
                          <RefreshCw size={14} className="animate-spin" /> Deleting...
                        </>
                      ) : (
                        <>
                          <Trash2 size={14} /> Delete
                        </>
                      )}
                    </button>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <button
                        type="button"
                        onClick={handleMarkInProgress}
                        disabled={
                          isUpdatingStatus ||
                          isReplying ||
                          normalizeComplaintStatus(selectedComplaint.status) === 'In Progress'
                        }
                        className="btn btn-secondary text-xs sm:text-sm py-1.5 px-3 flex items-center justify-center gap-1"
                        style={{ minHeight: '38px' }}
                      >
                        {isUpdatingStatus ? (
                          <>
                            <RefreshCw size={14} className="animate-spin" /> Updating...
                          </>
                        ) : normalizeComplaintStatus(selectedComplaint.status) === 'In Progress' ? (
                          <>
                            <Clock size={14} /> In Progress
                          </>
                        ) : (
                          <>
                            <Clock size={14} /> Mark In Progress
                          </>
                        )}
                      </button>

                      <button
                        type="submit"
                        disabled={isReplying || isUpdatingStatus}
                        className="btn btn-success text-xs sm:text-sm py-1.5 px-3 flex items-center justify-center gap-1"
                        style={{ backgroundColor: 'var(--color-success)', color: 'white', minHeight: '38px' }}
                      >
                        {isReplying ? (
                          <>
                            <RefreshCw size={14} className="animate-spin" /> Resolving...
                          </>
                        ) : (
                          <>
                            <CheckCircle size={14} /> Resolve Complaint
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => setSelectedComplaint(null)}
                        className="btn btn-secondary text-xs sm:text-sm py-1.5 px-4"
                        style={{ minHeight: '38px' }}
                      >
                        Close
                      </button>
                    </div>
                  </div>
                </form>
              ) : (
                <div
                  className="flex justify-between items-center gap-2 pt-2"
                  style={{ borderTop: '1px solid var(--color-border)' }}
                >
                  <button
                    type="button"
                    onClick={() => handleDeleteComplaint(selectedComplaint)}
                    disabled={deletingId === selectedComplaint.id}
                    className="btn btn-danger text-xs sm:text-sm py-1.5 px-3 flex items-center gap-1"
                    style={{ minHeight: '38px' }}
                    title="Delete complaint from Admin panel only"
                  >
                    {deletingId === selectedComplaint.id ? (
                      <>
                        <RefreshCw size={14} className="animate-spin" /> Deleting...
                      </>
                    ) : (
                      <>
                        <Trash2 size={14} /> Delete
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedComplaint(null)}
                    className="btn btn-secondary text-xs sm:text-sm py-1.5 px-4"
                    style={{ minHeight: '38px' }}
                  >
                    Close
                  </button>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
