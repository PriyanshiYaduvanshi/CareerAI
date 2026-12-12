// src/components/business/StatCard.js

/**
 * Reusable statistic card used across the Business Dashboard.
 * Reuses the same `.card.stat-card` / `.stat-icon` / `.stat-info` structure
 * as the User Dashboard's stat cards, so both dashboards share identical
 * card style, spacing, and typography.
 *
 * @param {React.ComponentType} icon   - lucide-react icon component
 * @param {string|number} value        - main stat value
 * @param {string} label               - stat label
 * @param {string} iconBg               - background color of the icon chip
 * @param {string} iconColor            - color of the icon
 */
export default function StatCard({ icon: Icon, value, label, iconBg, iconColor }) {
  return (
    <div className="card stat-card">
      <div className="stat-icon" style={{ background: iconBg, color: iconColor }}>
        {Icon && <Icon size={21} strokeWidth={2.2} />}
      </div>
      <div className="stat-info">
        <div className="value">{value}</div>
        <div className="label">{label}</div>
      </div>
    </div>
  );
}
