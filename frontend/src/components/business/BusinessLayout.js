// src/components/business/BusinessLayout.js
import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import BusinessSidebar from './BusinessSidebar';
import BusinessNavbar from './BusinessNavbar';

export default function BusinessLayout({ children }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const location = useLocation();

  useEffect(() => { setMobileNavOpen(false); }, [location.pathname]);

  return (
    <div className="page-layout">
      <BusinessSidebar open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />
      <div className="main-content">
        <BusinessNavbar onMenuClick={() => setMobileNavOpen(o => !o)} />
        <main className="page-inner">{children}</main>
      </div>
    </div>
  );
}
