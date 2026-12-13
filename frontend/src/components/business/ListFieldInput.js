// src/components/business/ListFieldInput.js
import { useState } from 'react';
import { X, Plus } from 'lucide-react';

/**
 * Reusable multi-item text field.
 * variant="chip" -> compact removable pills (good for short items like skills)
 * variant="list" -> full-width bulleted rows (good for longer sentences)
 */
export default function ListFieldInput({ value = [], onChange, placeholder, variant = 'chip' }) {
  const [draft, setDraft] = useState('');

  const addItem = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    if (variant === 'chip' && value.some(v => v.toLowerCase() === trimmed.toLowerCase())) {
      setDraft('');
      return;
    }
    onChange([...value, trimmed]);
    setDraft('');
  };

  const removeItem = (idx) => onChange(value.filter((_, i) => i !== idx));

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' || (variant === 'chip' && e.key === ',')) {
      e.preventDefault();
      addItem();
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
        />
        <button type="button" className="btn btn-outline btn-sm" onClick={addItem} style={{ flexShrink: 0 }}>
          <Plus size={15} /> Add
        </button>
      </div>

      {value.length > 0 && (
        variant === 'chip' ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            {value.map((item, idx) => (
              <span key={idx} className="badge badge-blue" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {item}
                <button type="button" onClick={() => removeItem(idx)} style={{ background: 'none', display: 'flex', color: 'inherit' }}>
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <ul style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {value.map((item, idx) => (
              <li key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13.5, background: 'var(--bg)', borderRadius: 'var(--radius-sm)', padding: '8px 10px' }}>
                <span style={{ flex: 1 }}>{item}</span>
                <button type="button" onClick={() => removeItem(idx)} style={{ background: 'none', color: 'var(--text-muted)', flexShrink: 0 }}>
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
