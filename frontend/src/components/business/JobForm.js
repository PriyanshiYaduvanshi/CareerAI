// src/components/business/JobForm.js
import { useState, useRef } from 'react';
import { Building2, Upload, X } from 'lucide-react';
import ListFieldInput from './ListFieldInput';
import '../../components/business/business.css';

const EMPLOYMENT_TYPES = [
  { value: 'full-time', label: 'Full-time' },
  { value: 'part-time', label: 'Part-time' },
  { value: 'contract', label: 'Contract' },
  { value: 'internship', label: 'Internship' },
  { value: 'temporary', label: 'Temporary' },
];

const WORK_MODES = [
  { value: 'onsite', label: 'Onsite' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'remote', label: 'Remote' },
];

const EXPERIENCE_LEVELS = [
  { value: 'entry', label: 'Entry Level' },
  { value: 'mid', label: 'Mid Level' },
  { value: 'senior', label: 'Senior' },
  { value: 'lead', label: 'Lead' },
  { value: 'executive', label: 'Executive' },
];

const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2MB

const emptyForm = {
  title: '',
  company: '',
  location: '',
  employmentType: 'full-time',
  workMode: 'onsite',
  experience: 'mid',
  salaryMin: '',
  salaryMax: '',
  currency: 'INR',
  vacancies: 1,
  deadline: '',
  requiredSkills: [],
  responsibilities: [],
  qualifications: [],
  benefits: [],
  description: '',
  companyLogo: '',
};

export default function JobForm({ initialValues, onSubmit, onCancel, submitLabel = 'Publish Job Post', submitting = false, serverErrors = [] }) {
  const [form, setForm] = useState({ ...emptyForm, ...initialValues });
  const [logoError, setLogoError] = useState('');
  const fileInputRef = useRef(null);

  const setField = (field) => (e) => setForm(prev => ({ ...prev, [field]: e.target.value }));
  const setListField = (field) => (list) => setForm(prev => ({ ...prev, [field]: list }));

  const handleLogoChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoError('');
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) {
      setLogoError('Please upload a PNG, JPG, WEBP, or SVG image.');
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setLogoError('Logo must be under 2MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setForm(prev => ({ ...prev, companyLogo: reader.result }));
    reader.readAsDataURL(file);
  };

  const removeLogo = () => {
    setForm(prev => ({ ...prev, companyLogo: '' }));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    onSubmit(form);
  };

  return (
    <form onSubmit={handleSubmit}>
      {serverErrors.length > 0 && (
        <div className="alert alert-error">
          <ul style={{ paddingLeft: 18, margin: 0 }}>
            {serverErrors.map((err, i) => <li key={i}>{err.msg || err.message || String(err)}</li>)}
          </ul>
        </div>
      )}

      {/* Company logo */}
      <div className="form-group">
        <label className="form-label">Company Logo</label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div className="biz-company-logo" style={{ overflow: 'hidden' }}>
            {form.companyLogo ? (
              <img src={form.companyLogo} alt="Company logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Building2 size={26} />
            )}
          </div>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png, image/jpeg, image/webp, image/svg+xml"
              onChange={handleLogoChange}
              style={{ display: 'none' }}
              id="job-logo-upload"
            />
            <label htmlFor="job-logo-upload" className="btn btn-outline btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={14} /> Upload Logo
            </label>
            {form.companyLogo && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={removeLogo} style={{ marginLeft: 8 }}>
                <X size={14} /> Remove
              </button>
            )}
            {logoError && <p className="form-error">{logoError}</p>}
            <p className="form-hint">PNG, JPG, WEBP, or SVG — up to 2MB.</p>
          </div>
        </div>
      </div>

      <div className="grid-2" style={{ gap: 16 }}>
        <div className="form-group">
          <label className="form-label">Job Title *</label>
          <input value={form.title} onChange={setField('title')} placeholder="e.g. Senior Frontend Engineer" required />
        </div>
        <div className="form-group">
          <label className="form-label">Company Name *</label>
          <input value={form.company} onChange={setField('company')} placeholder="e.g. careerAI Inc." required />
        </div>
      </div>

      <div className="grid-2" style={{ gap: 16 }}>
        <div className="form-group">
          <label className="form-label">Location *</label>
          <input value={form.location} onChange={setField('location')} placeholder="e.g. San Francisco, CA" required />
        </div>
        <div className="form-group">
          <label className="form-label">Work Mode *</label>
          <select value={form.workMode} onChange={setField('workMode')} required>
            {WORK_MODES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      </div>

      <div className="grid-2" style={{ gap: 16 }}>
        <div className="form-group">
          <label className="form-label">Employment Type *</label>
          <select value={form.employmentType} onChange={setField('employmentType')} required>
            {EMPLOYMENT_TYPES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Experience Level *</label>
          <select value={form.experience} onChange={setField('experience')} required>
            {EXPERIENCE_LEVELS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      </div>

      <div className="grid-3" style={{ gap: 16 }}>
        <div className="form-group">
          <label className="form-label">Min Salary (₹)</label>
          <input type="number" min="0" value={form.salaryMin} onChange={setField('salaryMin')} placeholder="e.g. 600000" />
        </div>
        <div className="form-group">
          <label className="form-label">Max Salary (₹)</label>
          <input type="number" min="0" value={form.salaryMax} onChange={setField('salaryMax')} placeholder="e.g. 1200000" />
        </div>
        <div className="form-group">
          <label className="form-label">Currency</label>
          <input value={form.currency} onChange={setField('currency')} placeholder="INR" maxLength={3} style={{ textTransform: 'uppercase' }} />
        </div>
      </div>

      <div className="grid-2" style={{ gap: 16 }}>
        <div className="form-group">
          <label className="form-label">Vacancies *</label>
          <input type="number" min="1" value={form.vacancies} onChange={setField('vacancies')} required />
        </div>
        <div className="form-group">
          <label className="form-label">Application Deadline *</label>
          <input type="date" value={form.deadline} onChange={setField('deadline')} required />
        </div>
      </div>

      <div className="form-group">
        <label className="form-label">Skills Required *</label>
        <ListFieldInput value={form.requiredSkills} onChange={setListField('requiredSkills')} placeholder="Type a skill and press Enter (e.g. React)" variant="chip" />
      </div>

      <div className="form-group">
        <label className="form-label">Responsibilities *</label>
        <ListFieldInput value={form.responsibilities} onChange={setListField('responsibilities')} placeholder="Add a responsibility and press Enter" variant="list" />
      </div>

      <div className="form-group">
        <label className="form-label">Qualifications *</label>
        <ListFieldInput value={form.qualifications} onChange={setListField('qualifications')} placeholder="Add a qualification and press Enter" variant="list" />
      </div>

      <div className="form-group">
        <label className="form-label">Benefits</label>
        <ListFieldInput value={form.benefits} onChange={setListField('benefits')} placeholder="Add a benefit and press Enter" variant="list" />
      </div>

      <div className="form-group">
        <label className="form-label">Job Description *</label>
        <textarea rows={6} value={form.description} onChange={setField('description')} placeholder="Describe the role, team, and what makes it exciting..." required minLength={30} />
        <p className="form-hint">At least 30 characters.</p>
      </div>

      <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? <><div className="spinner"></div> Saving...</> : submitLabel}
        </button>
        {onCancel && <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
