// controllers/businessInboxController.js
// Small, read-only endpoints that power the two navbar dropdowns in
// BusinessNavbar: the Calendar icon (upcoming interviews) and the Mail icon
// (recently sent candidate emails). Both are scoped to the logged-in
// business account only.
const Application = require('../models/Application');
const EmailHistory = require('../models/EmailHistory');

// @desc    Upcoming interviews (interviewDate in the future, status
//          'interview') across all of the logged-in business's jobs.
// @route   GET /api/business/inbox/upcoming-interviews
// @query   limit (default 5, max 20)
const getUpcomingInterviews = async (req, res, next) => {
  try {
    const limit = Math.max(1, Math.min(20, parseInt(req.query.limit, 10) || 5));

    const applications = await Application.find({
      business: req.user._id,
      status: 'interview',
      interviewDate: { $gte: new Date() },
    })
      .sort({ interviewDate: 1 })
      .limit(limit)
      .populate('user', 'name email avatar')
      .populate('job', 'title company');

    const interviews = applications.map((a) => ({
      _id: a._id,
      candidateName: a.user?.name || 'Candidate',
      candidateAvatar: a.user?.avatar || '',
      jobTitle: a.job?.title || a.jobTitle || 'Role',
      interviewDate: a.interviewDate,
      meetingLink: a.meetingLink || '',
    }));

    res.json({ success: true, count: interviews.length, interviews });
  } catch (error) { next(error); }
};

// @desc    Most recently sent candidate emails (Shortlisted / Interview /
//          Rejected / Custom) across all of the logged-in business's jobs.
// @route   GET /api/business/inbox/recent-emails
// @query   limit (default 5, max 20)
const getRecentEmails = async (req, res, next) => {
  try {
    const limit = Math.max(1, Math.min(20, parseInt(req.query.limit, 10) || 5));

    const emails = await EmailHistory.find({ business: req.user._id })
      .sort({ sentAt: -1 })
      .limit(limit)
      .select('application type toEmail subject candidateName jobTitle status sentAt');

    res.json({
      success: true,
      count: emails.length,
      emails: emails.map((e) => ({
        _id: e._id,
        applicationId: e.application,
        type: e.type,
        toEmail: e.toEmail,
        subject: e.subject,
        candidateName: e.candidateName,
        jobTitle: e.jobTitle,
        status: e.status,
        sentAt: e.sentAt,
      })),
    });
  } catch (error) { next(error); }
};

module.exports = { getUpcomingInterviews, getRecentEmails };
