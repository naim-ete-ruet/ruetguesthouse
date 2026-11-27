import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { complaintService, normalizeComplaintStatus } from '../../services/complaintService';
import { bookingService } from '../../services/bookingService';
import { AlertCircle, Plus, CheckCircle, Clock, RefreshCw, Trash2, X } from 'lucide-react';

export default function Complaints() {
  const { user } = useAuth();
  const [complaints, setComplaints] = useState([]);
  const [userBookings, setUserBookings] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState('');
  const [feedbackBanner, setFeedbackBanner] = useState(null);

  const [formData, setFormData] = useState({
    bookingId: '',
    roomNumber: '',
    subject: '',
    description: ''
  });

  const fetchData = useCallback(async (silent = false) => {
    if (!user?.id) return;
    if (!silent) setIsLoading(true);
    try {
      const [complaintsData, bookingsData] = await Promise.all([
        complaintService.getComplaintsByUser(user.id, user.role),
        bookingService.getUserBookings(user)
      ]);
      setComplaints(complaintsData || []);

      // Allow selecting any valid (non-cancelled, non-rejected, non-expired) booking
      setUserBookings(
        (bookingsData || []).filter(
          (b) =>
            b.bookingStatus !== 'CANCELLED' &&
            !String(b.approvalStatus || '').includes('REJECTED') &&
            b.approvalStatus !== 'EXPIRED'
        )
      );
    } catch (err) {
      console.error(err);
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchData();
    const handleSync = () => fetchData(true);
    window.addEventListener('complaintsChanged', handleSync);
    return () => window.removeEventListener('complaintsChanged', handleSync);
  }, [fetchData]);

  const handleBookingChange = (e) => {
    const bId = e.target.value;
    if (bId === 'GENERAL') {
      setFormData({
        ...formData,
        bookingId: 'GENERAL',
        roomNumber: formData.roomNumber || 'N/A'
      });
      return;
    }
    const booking = userBookings.find((b) => b.id === bId);
    setFormData({
      ...formData,
      bookingId: bId,
      roomNumber: booking?.assignedRoom || ''
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!formData.subject.trim() || !formData.description.trim()) {
      setFormError('Please enter both a subject and description for your complaint.');
      return;
    }

    setIsSubmitting(true);
    try {
      await complaintService.submitComplaint({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        userEmail: user.email,
        userMobile: user.mobile,
        bookingId: formData.bookingId || 'GENERAL',
        roomNumber: formData.roomNumber || 'N/A',
        subject: formData.subject.trim(),
        category: formData.subject.trim(),
        description: formData.description.trim()
      });
      setFormData({ bookingId: '', roomNumber: '', subject: '', description: '' });
      setShowForm(false);
      setFeedbackBanner({
        type: 'success',
        message: 'Your complaint has been submitted. Guest House Administration has been notified.'
      });
      await fetchData(true);
    } catch (err) {
      console.error(err);
      setFormError(err.message || 'Failed to submit complaint. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteComplaint = async (complaint) => {
    const confirmed = window.confirm(
      `Remove complaint #${complaint.id} from your panel?\n\nNote: This will only remove it from your view. Guest House Administration will still retain their record.`
    );
    if (!confirmed) return;

    setDeletingId(complaint.id);
    try {
      await complaintService.deleteComplaintForPortal(complaint.id, user.role, user.id);
      setComplaints((prev) => prev.filter((c) => c.id !== complaint.id));
      setFeedbackBanner({
        type: 'info',
        message: `Complaint #${complaint.id} removed from your panel.`
      });
    } catch (err) {
      console.error(err);
      setFeedbackBanner({
        type: 'danger',
        message: 'Failed to remove complaint. Please try again.'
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

  return (
    <div className="container">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold">My Complaints</h1>
          <p className="text-xs sm:text-sm text-muted">
            Submit issues related to your room or stay and track administration resolutions.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowForm(!showForm);
            setFormError('');
          }}
          className="btn btn-primary flex items-center justify-center gap-2 w-full sm:w-auto"
          style={{ minHeight: '44px' }}
        >
          <Plus size={18} /> {showForm ? 'Cancel' : 'New Complaint'}
        </button>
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
            aria-label="Dismiss message"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {showForm && (
        <div className="card mb-8 animate-fade-in">
          <h2
            className="text-lg font-bold mb-4 pb-2"
            style={{ borderBottom: '1px solid var(--color-border)' }}
          >
            Submit a New Complaint
          </h2>
          <form onSubmit={handleSubmit}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <div className="form-group mb-0">
                <label htmlFor="complaint-booking" className="form-label">
                  Related Booking
                </label>
                <select
                  id="complaint-booking"
                  className="form-select"
                  value={formData.bookingId}
                  onChange={handleBookingChange}
                  required
                >
                  <option value="">Select a booking...</option>
                  {userBookings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.id} - {b.assignedRoom ? `Room ${b.assignedRoom}` : (b.requestedRoomType || 'Room')}
                    </option>
                  ))}
                  <option value="GENERAL">General / Other (No Specific Booking)</option>
                </select>
              </div>
              <div className="form-group mb-0">
                <label htmlFor="complaint-room" className="form-label">
                  Room Number
                </label>
                <input
                  id="complaint-room"
                  type="text"
                  className="form-input"
                  value={formData.roomNumber}
                  onChange={(e) => setFormData({ ...formData, roomNumber: e.target.value })}
                  placeholder="e.g. 301 (or N/A)"
                  required
                />
              </div>
            </div>

            <div className="form-group mb-4">
              <label htmlFor="complaint-subject" className="form-label">
                Subject
              </label>
              <input
                id="complaint-subject"
                type="text"
                className="form-input"
                value={formData.subject}
                onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                placeholder="Brief summary of the issue"
                required
              />
            </div>

            <div className="form-group mb-4">
              <label htmlFor="complaint-description" className="form-label">
                Description
              </label>
              <textarea
                id="complaint-description"
                className="form-input"
                rows="4"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="Provide detailed information about your complaint..."
                required
              ></textarea>
            </div>

            {formError && (
              <p className="text-xs mb-4 flex items-center gap-1 font-medium" style={{ color: '#EF4444' }}>
                <AlertCircle size={14} /> {formError}
              </p>
            )}

            <div className="flex justify-end gap-3">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowForm(false)}
                disabled={isSubmitting}
                style={{ minHeight: '44px' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary flex items-center justify-center gap-2"
                disabled={isSubmitting}
                style={{ minHeight: '44px', minWidth: '150px' }}
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw size={16} className="animate-spin" />
                    <span>Submitting...</span>
                  </>
                ) : (
                  <span>Submit Complaint</span>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {isLoading && !showForm ? (
        <div className="text-center py-8 text-muted">Loading complaints...</div>
      ) : complaints.length === 0 ? (
        <div className="card text-center py-8">
          <AlertCircle size={48} className="mx-auto text-muted mb-4" />
          <h3 className="text-lg font-medium text-muted">No complaints found</h3>
          <p className="text-sm text-muted mt-1">You haven't submitted any complaints yet.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {complaints.map((complaint) => {
            const normStatus = normalizeComplaintStatus(complaint.status);
            return (
              <div key={complaint.id} className="card">
                <div className="flex justify-between items-start gap-3 mb-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <span className="font-bold text-lg">{complaint.subject}</span>
                      <span className={`badge ${getStatusBadgeClass(complaint.status)}`}>
                        {normStatus}
                      </span>
                    </div>
                    <div className="text-xs text-muted flex flex-wrap gap-x-4 gap-y-1">
                      <span>ID: {complaint.id}</span>
                      <span>Booking: {complaint.bookingId || 'GENERAL'}</span>
                      <span>Room: {complaint.roomNumber || 'N/A'}</span>
                      <span>
                        Date: {complaint.createdAt ? new Date(complaint.createdAt).toLocaleDateString() : 'N/A'}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteComplaint(complaint)}
                    disabled={deletingId === complaint.id}
                    className="btn btn-danger text-xs py-1.5 px-2.5 flex items-center gap-1 flex-shrink-0"
                    style={{ minHeight: '34px', minWidth: '34px' }}
                    title="Remove this complaint from your panel only"
                    aria-label={`Remove complaint ${complaint.id}`}
                  >
                    {deletingId === complaint.id ? (
                      <RefreshCw size={14} className="animate-spin" />
                    ) : (
                      <>
                        <Trash2 size={14} /> <span className="hidden sm:inline">Remove</span>
                      </>
                    )}
                  </button>
                </div>

                <div
                  className="mt-3 p-3 rounded text-sm"
                  style={{ backgroundColor: 'var(--color-background)' }}
                >
                  <p className="whitespace-pre-wrap">{complaint.description}</p>
                </div>

                {normStatus === 'In Progress' && !complaint.adminReply && (
                  <div
                    className="mt-3 p-3 rounded text-xs sm:text-sm flex items-center gap-2"
                    style={{
                      backgroundColor: 'rgba(245, 158, 11, 0.08)',
                      border: '1px solid var(--color-warning)'
                    }}
                  >
                    <Clock size={16} className="text-warning flex-shrink-0" />
                    <span>
                      <strong>In Progress:</strong> Guest House Administration is currently looking into your complaint.
                    </span>
                  </div>
                )}

                {(complaint.adminReply || normStatus === 'Resolved') && (
                  <div
                    className="mt-3 p-3 rounded text-sm"
                    style={{
                      backgroundColor: 'rgba(16, 185, 129, 0.06)',
                      border: '1px solid var(--color-success)'
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <strong className="text-success flex items-center gap-1.5">
                        <CheckCircle size={15} /> Admin Resolution / Reply
                      </strong>
                      {complaint.resolvedAt && (
                        <span className="text-xs text-muted">
                          Resolved: {new Date(complaint.resolvedAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap">
                      {complaint.adminReply || 'Your complaint has been resolved by Guest House Administration.'}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
