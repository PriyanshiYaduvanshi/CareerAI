// src/pages/NotificationsPage.js
//
// The candidate-side counterpart to
// pages/business/BusinessNotificationsPage.js. Reached by clicking the
// bell icon in TopBar.js or the Notifications shortcut in Sidebar.js —
// neither of those opens a popup anymore; both navigate here instead.
import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, CalendarClock, Gift, ClipboardCheck, Bell } from 'lucide-react';
import { notificationsAPI } from '../utils/api';
import './NotificationsPage.css';

// Every notification this platform generates is Notification.type ===
// 'application' (the backend only ever creates one when a candidate is
// selected for the next recruitment round — see
// backend/controllers/notificationsController.js's notifyRoundAdvancement),
// so we pick an icon/color from keywords in the title rather than a
// dedicated notification sub-type.
const iconFor = (title = '') => {
  const t = title.toLowerCase();
  if (t.includes('shortlist')) return { icon: CheckCircle2, bg: '#ECFDF5', color: '#059669' };
  if (t.includes('screening')) return { icon: ClipboardCheck, bg: '#F5F3FF', color: '#7C3AED' };
  if (t.includes('interview')) return { icon: CalendarClock, bg: '#EFF6FF', color: '#2563EB' };
  if (t.includes('offer')) return { icon: Gift, bg: '#FFFBEB', color: '#D97706' };
  return { icon: Bell, bg: 'var(--bg)', color: 'var(--text-secondary)' };
};

const timeAgo = (dateStr) => {
  const diffMs = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
};

export default function NotificationsPage() {
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [marking, setMarking] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    notificationsAPI.getAll({ limit: 50 })
      .then(res => setNotifications(res.data.notifications || []))
      .catch(() => setNotifications([]))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleMarkAllRead = async () => {
    setMarking(true);
    try {
      await notificationsAPI.markAllRead();
      setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
    } catch { /* ignore */ }
    setMarking(false);
  };

  const handleNotifClick = async (n) => {
    if (!n.isRead) {
      try {
        await notificationsAPI.markRead(n._id);
        setNotifications(prev => prev.map(x => x._id === n._id ? { ...x, isRead: true } : x));
      } catch { /* ignore */ }
    }
    if (n.link) navigate(n.link);
  };

  const unreadCount = notifications.filter(n => !n.isRead).length;

  return (
    <div className="notifications-page">
      <div className="page-header-row">
        <div>
          <h3 className="page-title" style={{ fontSize: 20 }}>
            Notifications {unreadCount > 0 && <span className="badge badge-blue">{unreadCount} unread</span>}
          </h3>
          <p style={{ color: 'var(--text-secondary)', fontSize: 13.5, marginTop: 4 }}>
            Updates on your applications, straight from the businesses you've applied to.
          </p>
        </div>
        {unreadCount > 0 && (
          <button className="btn btn-ghost btn-sm" onClick={handleMarkAllRead} disabled={marking}>
            {marking ? 'Marking…' : 'Mark all as read'}
          </button>
        )}
      </div>

      <div className="card">
        {loading ? (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <div className="spinner spinner-blue" style={{ margin: '0 auto' }}></div>
          </div>
        ) : notifications.length > 0 ? (
          <div className="notif-page-list">
            {notifications.map(n => {
              const cfg = iconFor(n.title);
              const Icon = cfg.icon;
              return (
                <div
                  key={n._id}
                  className={`notif-page-item ${!n.isRead ? 'unread' : ''}`}
                  onClick={() => handleNotifClick(n)}
                  style={{ cursor: 'pointer' }}
                >
                  <div className="notif-page-icon" style={{ background: cfg.bg, color: cfg.color }}>
                    <Icon size={17} />
                  </div>
                  <div className="notif-page-text">
                    <div className="title">{n.title}</div>
                    {n.message && <div className="desc">{n.message}</div>}
                  </div>
                  <div className="notif-page-time">{timeAgo(n.createdAt)}</div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <div className="icon"><Bell size={40} strokeWidth={1.6} /></div>
            <h3>You're all caught up!</h3>
            <p>We'll let you know here when a business moves your application to the next round.</p>
          </div>
        )}
      </div>
    </div>
  );
}
