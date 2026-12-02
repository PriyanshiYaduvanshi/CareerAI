// routes/businessInbox.js
const express = require('express');
const { getUpcomingInterviews, getRecentEmails } = require('../controllers/businessInboxController');
const { protect, requireBusiness } = require('../middleware/auth');

const router = express.Router();

// Every route below requires a logged-in business (company) account.
router.use(protect, requireBusiness);

router.get('/upcoming-interviews', getUpcomingInterviews);
router.get('/recent-emails', getRecentEmails);

module.exports = router;
