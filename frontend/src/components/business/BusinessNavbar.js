// src/components/business/BusinessNavbar.js
import { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
  Search, Bell, Mail, Calendar, Menu, Briefcase, Users, Video, Send,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { notificationsAPI, businessSearchAPI, businessInboxAPI } from '../../utils/api';
import './BusinessNavbar.css';

const timeAgo = (dateStr) => {
  if (!dateStr) return '';
  const diffMs = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
};

const formatInterviewDate = (dateStr) => {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

export default function BusinessNavbar({ onMenuClick = () => {} }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const showSearch = pathname !== '/business/dashboard';

  const companyName = user?.companyName || user?.name || 'Company';

  // Notifications — no popup here anymore; the bell just shows an unread
  // badge and navigates straight to the dedicated Notifications page.
  const [unreadCount, setUnreadCount] = useState(0);

  // Calendar — upcoming interviews
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [interviews, setInterviews] = useState([]);
  const [interviewsLoading, setInterviewsLoading] = useState(false);
  const calendarRef = useRef(null);

  // Mail — recently sent candidate emails
  const [mailOpen, setMailOpen] = useState(false);
  const [recentEmails, setRecentEmails] = useState([]);
  const [emailsLoading, setEmailsLoading] = useState(false);
  const mailRef = useRef(null);

  // Search
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef(null);
  const debounceRef = useRef(null);

  const loadUnreadCount = useCallback(() => {
    notificationsAPI.getAll({ limit: 1 })
      .then(res => setUnreadCount(res.data.unreadCount || 0))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadUnreadCount();
    const interval = setInterval(loadUnreadCount, 60000); // refresh every minute
    return () => clearInterval(interval);
  }, [loadUnreadCount]);

  useEffect(() => {
    const onClick = (e) => {
      if (calendarRef.current && !calendarRef.current.contains(e.target)) setCalendarOpen(false);
      if (mailRef.current && !mailRef.current.contains(e.target)) setMailOpen(false);
      if (searchRef.current && !searchRef.current.contains(e.target)) setSearchOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const handleBellClick = () => navigate('/business/notifications');

  const handleCalendarClick = () => {
    const opening = !calendarOpen;
    setCalendarOpen(opening);
    setMailOpen(false);
    if (opening) {
      setInterviewsLoading(true);
      businessInboxAPI.getUpcomingInterviews({ limit: 6 })
        .then(res => setInterviews(res.data.interviews || []))
        .catch(() => setInterviews([]))
        .finally(() => setInterviewsLoading(false));
    }
  };

  const handleMailClick = () => {
    const opening = !mailOpen;
    setMailOpen(opening);
    setCalendarOpen(false);
    if (opening) {
      setEmailsLoading(true);
      businessInboxAPI.getRecentEmails({ limit: 6 })
        .then(res => setRecentEmails(res.data.emails || []))
        .catch(() => setRecentEmails([]))
        .finally(() => setEmailsLoading(false));
    }
  };

  const handleSearchChange = (e) => {
    const val = e.target.value;
    setQuery(val);
    setSearchOpen(true);
    clearTimeout(debounceRef.current);
    if (!val.trim()) { setResults(null); return; }
    setSearching(true);
    debounceRef.current = setTimeout(() => {
      businessSearchAPI.query(val.trim())
        .then(res => setResults(res.data))
        .catch(() => setResults({ jobs: [], applicants: [] }))
        .finally(() => setSearching(false));
    }, 350);
  };

  return (
    <header className="biz-navbar">
      <button className="biz-menu-btn" onClick={onMenuClick} aria-label="Open menu">
        <Menu size={20} />
      </button>
      {showSearch && (
        <div className="biz-navbar-search" ref={searchRef}>
          <Search size={16} className="biz-search-icon" />
          <input
            type="text"
            placeholder="Search candidates, jobs..."
            value={query}
            onChange={handleSearchChange}
            onFocus={() => query && setSearchOpen(true)}
          />

          {searchOpen && query && (
            <div className="biz-search-dropdown">
              {searching ? (
                <div className="biz-notif-empty">Searching…</div>
              ) : results && (results.jobs.length > 0 || results.applicants.length > 0) ? (
                <>
                  {results.jobs.length > 0 && (
                    <div className="biz-search-group">
                      <div className="biz-search-group-label">Jobs</div>
                      {results.jobs.map(j => (
                        <Link key={j._id} to="/business/jobs" className="biz-search-result" onClick={() => setSearchOpen(false)}>
                          <span className="biz-search-result-icon"><Briefcase size={14} /></span>
                          <div>
                            <div className="biz-search-result-title">{j.title}</div>
                            <div className="biz-search-result-sub">{j.location} · {j.status === 'open' ? 'Open' : 'Closed'}</div>
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                  {results.applicants.length > 0 && (
                    <div className="biz-search-group">
                      <div className="biz-search-group-label">Candidates</div>
                      {results.applicants.map((a, i) => (
                        <Link key={i} to="/business/applicants" className="biz-search-result" onClick={() => setSearchOpen(false)}>
                          <span className="biz-search-result-icon"><Users size={14} /></span>
                          <div>
                            <div className="biz-search-result-title">{a.name}</div>
                            <div className="biz-search-result-sub">{a.jobTitle} · {a.status}</div>
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="biz-notif-empty">No results for "{query}"</div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="biz-navbar-right">
        <div className="biz-notif-wrap" ref={calendarRef}>
          <button className="biz-icon-btn" onClick={handleCalendarClick} title="Upcoming interviews">
            <Calendar size={18} />
            {interviews.length > 0 && <span className="biz-notif-dot">{interviews.length}</span>}
          </button>

          {calendarOpen && (
            <div className="biz-notif-menu">
              <div className="biz-notif-menu-head"><span>Upcoming Interviews</span></div>
              <div className="biz-notif-menu-list">
                {interviewsLoading ? (
                  <div className="biz-notif-empty">Loading…</div>
                ) : interviews.length === 0 ? (
                  <div className="biz-notif-empty">No interviews scheduled.</div>
                ) : (
                  interviews.map(i => (
                    <button
                      key={i._id}
                      className="biz-notif-menu-item"
                      onClick={() => { setCalendarOpen(false); navigate('/business/applicants'); }}
                    >
                      <span className="biz-notif-menu-item-dot active" />
                      <div>
                        <div className="biz-notif-menu-item-title">{i.candidateName} — {i.jobTitle}</div>
                        <div className="biz-notif-menu-item-msg">
                          {formatInterviewDate(i.interviewDate)}
                          {i.meetingLink && <> · <Video size={11} style={{ verticalAlign: 'middle' }} /> Meeting link attached</>}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <div className="biz-notif-wrap" ref={mailRef}>
          <button className="biz-icon-btn" onClick={handleMailClick} title="Recently sent emails">
            <Mail size={18} />
          </button>

          {mailOpen && (
            <div className="biz-notif-menu">
              <div className="biz-notif-menu-head"><span>Recently Sent</span></div>
              <div className="biz-notif-menu-list">
                {emailsLoading ? (
                  <div className="biz-notif-empty">Loading…</div>
                ) : recentEmails.length === 0 ? (
                  <div className="biz-notif-empty">No emails sent yet.</div>
                ) : (
                  recentEmails.map(e => (
                    <button
                      key={e._id}
                      className="biz-notif-menu-item"
                      onClick={() => { setMailOpen(false); navigate('/business/applicants'); }}
                    >
                      <span className={`biz-notif-menu-item-dot ${e.status === 'sent' ? 'active' : ''}`} />
                      <div>
                        <div className="biz-notif-menu-item-title"><Send size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />{e.subject}</div>
                        <div className="biz-notif-menu-item-msg">
                          To {e.candidateName || e.toEmail} · {e.jobTitle} · {timeAgo(e.sentAt)}
                          {e.status === 'failed' && ' · Failed'}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <button className="biz-icon-btn biz-notif-wrap" onClick={handleBellClick} title="Notifications">
          <Bell size={18} />
          {unreadCount > 0 && <span className="biz-notif-dot">{unreadCount > 9 ? '9+' : unreadCount}</span>}
        </button>

        <button className="biz-navbar-profile" onClick={() => navigate('/business/company-profile')}>
          <div className="biz-navbar-avatar">{companyName?.[0]?.toUpperCase() || 'C'}</div>
          <span className="biz-navbar-name">{companyName}</span>
        </button>
      </div>
    </header>
  );
}
