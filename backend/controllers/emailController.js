// controllers/emailController.js
// Lets a business send Shortlisted / Interview Invitation / Rejected /
// Custom emails to an applicant. Candidate Name, Company Name, and Job
// Title are always merged in automatically from the application record;
// Interview Date and Meeting Link are merged in when provided (interview
// emails only). Every send is logged to EmailHistory, and — unless the
// caller opts out — the application's status is updated to match.
const mongoose = require('mongoose');
const Application = require('../models/Application');
const EmailHistory = require('../models/EmailHistory');
const emailService = require('../utils/emailService');
const { notifyRoundAdvancement } = require('./notificationsController');

const EMAIL_TYPES = ['shortlisted', 'interview', 'rejected', 'custom'];

// The application status each email type represents. Custom emails don't
// carry an implicit status change.
const STATUS_FOR_TYPE = {
  shortlisted: 'shortlisted',
  interview: 'interview',
  rejected: 'rejected',
  custom: null,
};

const EMAIL_TYPE_LABELS = {
  shortlisted: 'Shortlisted Email',
  interview: 'Interview Invitation',
  rejected: 'Rejection Email',
  custom: 'Custom Email',
};

// Loads the application and verifies it belongs to one of the logged-in
// business's job postings. Returns null (and has already 404'd) if not.
const loadOwnedApplication = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    res.status(400).json({ success: false, message: 'Invalid applicant id' });
    return null;
  }
  const application = await Application.findById(req.params.id)
    .populate('user', 'name email')
    .populate('job', 'title company postedByUser');

  if (!application || !application.job || String(application.job.postedByUser) !== String(req.user._id)) {
    res.status(404).json({ success: false, message: 'Applicant not found' });
    return null;
  }
  if (!application.user?.email) {
    res.status(400).json({ success: false, message: 'This candidate has no email address on file.' });
    return null;
  }
  return application;
};

// @desc    Send a Shortlisted / Interview Invitation / Rejected / Custom
//          email to an applicant. Auto-fills Candidate Name, Company Name,
//          Job Title (and Interview Date + Meeting Link for interviews).
//          Updates the application's status and stores the email in history.
// @route   POST /api/business/applicants/:id/send-email
// @body    { type, interviewDate?, meetingLink?, subject?, message?, updateStatus? }
const sendApplicantEmail = async (req, res, next) => {
  try {
    const { type, interviewDate, meetingLink, subject, message } = req.body;
    const updateStatus = req.body.updateStatus !== false; // default true

    if (!type || !EMAIL_TYPES.includes(type)) {
      return res.status(400).json({ success: false, message: `type must be one of: ${EMAIL_TYPES.join(', ')}` });
    }
    if (type === 'custom' && (!message || !message.trim())) {
      return res.status(400).json({ success: false, message: 'A message is required for a custom email.' });
    }
    if (type === 'interview' && interviewDate && Number.isNaN(new Date(interviewDate).getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid interview date.' });
    }

    const application = await loadOwnedApplication(req, res);
    if (!application) return;

    const candidateName = application.user.name || 'Candidate';
    const companyName = req.user.companyName || req.user.name || 'Our Company';
    const jobTitle = application.job.title || application.jobTitle || 'the role';
    const parsedInterviewDate = type === 'interview' && interviewDate ? new Date(interviewDate) : null;
    const cleanMeetingLink = type === 'interview' ? (meetingLink || '').trim() : '';

    const templateData = {
      candidateName,
      companyName,
      jobTitle,
      interviewDate: parsedInterviewDate,
      meetingLink: cleanMeetingLink,
      customSubject: subject,
      customMessage: message,
    };

    const rendered = emailService.renderEmail(type, templateData);
    const result = await emailService.sendMail({
      to: application.user.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });

    const targetStatus = updateStatus ? STATUS_FOR_TYPE[type] : null;

    // Always log the attempt, success or failure.
    const historyEntry = await EmailHistory.create({
      application: application._id,
      job: application.job._id,
      business: req.user._id,
      candidate: application.user._id,
      type,
      toEmail: application.user.email,
      subject: rendered.subject,
      bodyHtml: rendered.html,
      bodyText: rendered.text,
      candidateName,
      companyName,
      jobTitle,
      interviewDate: parsedInterviewDate,
      meetingLink: cleanMeetingLink,
      statusUpdatedTo: targetStatus || '',
      status: result.success ? 'sent' : 'failed',
      errorMessage: result.success ? '' : result.error,
    });

    if (!result.success) {
      return res.status(502).json({
        success: false,
        message: `Email could not be sent: ${result.error}`,
        emailHistory: historyEntry,
      });
    }

    // Apply the status change + interview details, and record it in the
    // application's timeline, so this shows up in Status History too.
    const previousStatus = application.status;
    if (targetStatus) {
      application.status = targetStatus;
      application.timeline.push({
        status: targetStatus,
        note: `${EMAIL_TYPE_LABELS[type]} sent to candidate`,
        changedBy: 'business',
      });
    }
    if (type === 'interview') {
      if (parsedInterviewDate) application.interviewDate = parsedInterviewDate;
      if (cleanMeetingLink) application.meetingLink = cleanMeetingLink;
    }
    application.lastEmailSentAt = new Date();
    application.lastEmailType = type;
    await application.save();

    // Best-effort in-app notification — never blocks the response.
    // notifyRoundAdvancement only actually creates a notification when
    // targetStatus is a "next round" status (shortlisted/interview here —
    // rejected and custom emails intentionally produce no in-app
    // notification, only the email itself), keeping this in sync with the
    // manual status-update flow in businessApplicantsController.
    try {
      await notifyRoundAdvancement({ application, previousStatus, newStatus: targetStatus, jobTitle, company: companyName });
    } catch (notifyErr) {
      // ignore
    }

    res.json({
      success: true,
      message: `${EMAIL_TYPE_LABELS[type]} sent to ${application.user.email}`,
      application: {
        _id: application._id,
        status: application.status,
        timeline: application.timeline,
        interviewDate: application.interviewDate,
        meetingLink: application.meetingLink,
      },
      emailHistory: historyEntry,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get the email history for a single applicant (most recent first).
// @route   GET /api/business/applicants/:id/emails
const getApplicantEmailHistory = async (req, res, next) => {
  try {
    const application = await loadOwnedApplication(req, res);
    if (!application) return;

    const emails = await EmailHistory.find({ application: application._id }).sort({ createdAt: -1 });
    res.json({ success: true, count: emails.length, emails });
  } catch (error) {
    next(error);
  }
};

module.exports = { sendApplicantEmail, getApplicantEmailHistory };
