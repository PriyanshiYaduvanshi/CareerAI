// src/components/business/BusinessSidebar.js
import { NavLink, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Briefcase, Users, Building2, Settings, Bell, LogOut, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import logo from '../../assets/careerai-logo.png';
import '../common/Sidebar.css';

const NAV_ITEMS = [
  { path: '/business/dashboard',       icon: LayoutDashboard, label: 'Dashboard' },
  { path: '/business/jobs',            icon: Briefcase,        label: 'Manage Jobs' },
  { path: '/business/applicants',      icon: Users,            label: 'Applicants' },
  { path: '/business/company-profile', icon: Building2,        label: 'Company Profile' },
  { path: '/business/settings',        icon: Settings,         label: 'Settings' },
  { path: '/business/notifications',   icon: Bell,             label: 'Notifications' },
];

// `open` / `onClose` control the mobile slide-in drawer state (owned by
// BusinessLayout) — see Sidebar.js for the equivalent candidate-side
// implementation this mirrors.
export default function BusinessSidebar({ open = false, onClose = () => {} }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => { logout(); navigate('/login'); onClose(); };

  const companyName = user?.companyName || user?.name || 'Company';

  return (
    <>
      {open && <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" />}
      <aside className={`sidebar ${open ? 'mobile-open' : ''}`}>
        <div className="sidebar-logo">
          <span className="logo-chip">
            <img src={logo} alt="careerAI" className="sidebar-logo-img" />
          </span>
          <button className="sidebar-close-btn" onClick={onClose} aria-label="Close menu">
            <X size={20} />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          {NAV_ITEMS.map(item => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                onClick={onClose}
              >
                <span className="nav-icon"><Icon size={17} strokeWidth={2} /></span>
                <span className="nav-label">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="user-mini">
            <div className="user-avatar">{companyName?.[0]?.toUpperCase() || 'C'}</div>
            <div className="user-info">
              <div className="user-name">{companyName}</div>
              <div className="user-email">{user?.email}</div>
            </div>
          </div>
          <button className="logout-btn" onClick={handleLogout} aria-label="Logout" title="Logout">
            <LogOut size={16} />
          </button>
        </div>
      </aside>
    </>
  );
}
