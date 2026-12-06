// controllers/notificationsController.js
const Notification = require('../models/Notification');
const {
  ROUND_ADVANCEMENT_STATUSES,
  STATUS_DISPLAY_LABELS,
  STATUS_NOTIFICATION_TITLES,
} = require('../utils/applicationConstants');

// @desc    Get current user's notifications (most recent first)
// @route   GET /api/notifications
const getNotifications = async (req, res, next) => {
  try {
    const { limit = 20 } = req.query;
    const notifications = await Notification.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .limit(Number(limit));
    const unreadCount = await Notification.countDocuments({ user: req.user._id, isRead: false });

    res.json({ success: true, count: notifications.length, unreadCount, notifications });
  } catch (error) { next(error); }
};

// @desc    Mark a single notification as read
// @route   PATCH /api/notifications/:id/read
const markAsRead = async (req, res, next) => {
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id },
      { isRead: true },
      { new: true }
    );
    if (!notification) return res.status(404).json({ success: false, message: 'Notification not found' });
    res.json({ success: true, notification });
  } catch (error) { next(error); }
};

// @desc    Mark all notifications as read
// @route   PATCH /api/notifications/read-all
const markAllAsRead = async (req, res, next) => {
  try {
    await Notification.updateMany({ user: req.user._id, isRead: false }, { isRead: true });
    res.json({ success: true, message: 'All notifications marked as read' });
  } catch (error) { next(error); }
};

// @desc    Delete a notification
// @route   DELETE /api/notifications/:id
const deleteNotification = async (req, res, next) => {
  try {
    await Notification.findOneAndDelete({ _id: req.params.id, user: req.user._id });
    res.json({ success: true, message: 'Notification removed' });
  } catch (error) { next(error); }
};

// Low-level helper that actually writes a Notification document. Not
// exposed as a route, and — outside of this file — should not be called
// directly by other controllers. Everything else in the codebase that
// wants to notify a candidate about their application should go through
// notifyRoundAdvancement below instead, so there is exactly one policy
// (and one place to change it) for when a notification gets created.
const createNotification = async ({ userId, type = 'system', title, message = '', link = '' }) => {
  try {
    await Notification.create({ user: userId, type, title, message, link });
  } catch (error) {
    console.error('Failed to create notification:', error.message);
  }
};

// The SINGLE entry point for candidate application notifications.
//
// Per product policy, an in-app notification is only ever created when an
// applicant is selected/advanced into the next recruitment round (see
// ROUND_ADVANCEMENT_STATUSES in utils/applicationConstants.js) — never for
// every intermediate status change, and never for the applicant's own
// actions (applying, withdrawing, etc.). Both businessApplicantsController
// (manual status change) and emailController (status change via a
// shortlisted/interview email) call this same function, so the two flows
// can never drift out of sync with each other or with this policy.
//
// Silently no-ops (does not create anything) when:
//   - there is no real status change (previousStatus === newStatus), or
//   - newStatus is not one of the round-advancement statuses (e.g. it's a
//     rejection, a withdrawal, or a lateral/administrative change).
const notifyRoundAdvancement = async ({ application, previousStatus, newStatus, jobTitle, company }) => {
  if (!newStatus || newStatus === previousStatus) return;
  if (!ROUND_ADVANCEMENT_STATUSES.includes(newStatus)) return;

  const resolvedJobTitle = jobTitle || application?.job?.title || application?.jobTitle || 'the role';
  const resolvedCompany = company || application?.job?.company || application?.company || 'the company';
  const userId = application?.user?._id || application?.user;
  if (!userId) return;

  await createNotification({
    userId,
    type: 'application',
    title: STATUS_NOTIFICATION_TITLES[newStatus] || 'Application status updated',
    message: `Your application for ${resolvedJobTitle} at ${resolvedCompany} is now "${STATUS_DISPLAY_LABELS[newStatus] || newStatus}"`,
    link: '/applications',
  });
};

module.exports = {
  getNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  createNotification,
  notifyRoundAdvancement,
};
