// models/EmailHistory.js
const mongoose = require('mongoose');

const emailHistorySchema = new mongoose.Schema({
  application: { type: mongoose.Schema.Types.ObjectId, ref: 'Application', required: true },
  job:         { type: mongoose.Schema.Types.ObjectId, ref: 'Job' },
  business:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // sender (company account)
  candidate:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // recipient

  type: {
    type: String,
    enum: ['shortlisted', 'interview', 'rejected', 'custom'],
    required: true,
  },

  // Rendered content actually sent, kept verbatim for the history log
  // (independent of later edits to the candidate/job/business records).
  toEmail:      { type: String, required: true },
  subject:      { type: String, required: true },
  bodyHtml:     { type: String, required: true },
  bodyText:     { type: String, default: '' },

  // Snapshot of the merge-field values used to render the template.
  candidateName: { type: String, default: '' },
  companyName:   { type: String, default: '' },
  jobTitle:      { type: String, default: '' },
  interviewDate: { type: Date, default: null },
  meetingLink:   { type: String, default: '' },

  statusUpdatedTo: { type: String, default: '' }, // application status set as a result of this email, if any

  status:       { type: String, enum: ['sent', 'failed'], default: 'sent' },
  errorMessage: { type: String, default: '' },
  sentAt:       { type: Date, default: Date.now },
}, { timestamps: true });

emailHistorySchema.index({ application: 1, createdAt: -1 });
emailHistorySchema.index({ business: 1, createdAt: -1 });

module.exports = mongoose.model('EmailHistory', emailHistorySchema);
