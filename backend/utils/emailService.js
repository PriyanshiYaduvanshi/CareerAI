// utils/emailService.js
// Sends business → candidate emails (Shortlisted / Interview Invitation /
// Rejected / Custom) using nodemailer, with polished HTML templates that
// automatically merge in Candidate Name, Company Name, Job Title, and
// (for interviews) Interview Date + Meeting Link.
//
// If SMTP credentials aren't configured (SMTP_HOST / SMTP_USER / SMTP_PASS),
// the transporter falls back to nodemailer's built-in "jsonTransport",
// which doesn't hit the network — it just returns the fully-rendered
// message. This lets the whole feature (including status updates + email
// history) be exercised and tested with zero external configuration,
// while still sending real mail the moment real SMTP creds are supplied.
const nodemailer = require('nodemailer');

let cachedTransporter = null;

const isSmtpConfigured = () =>
  !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

const getTransporter = () => {
  if (cachedTransporter) return cachedTransporter;

  if (isSmtpConfigured()) {
    cachedTransporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === 'true', // true for port 465, false for 587/25
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  } else {
    // Dry-run mode: no network calls, message is just returned as JSON.
    cachedTransporter = nodemailer.createTransport({ jsonTransport: true });
  }
  return cachedTransporter;
};

const FROM_ADDRESS = () => process.env.SMTP_FROM || 'CareerAI Hiring <no-reply@careerai.com>';

const escapeHtml = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const formatInterviewDate = (date) => {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
};

// ─── Shared HTML shell ──────────────────────────────────────────────────────
// Table-based layout + inline styles for maximum email-client compatibility.
const wrapTemplate = ({ accentColor, headline, bodyHtml, companyName }) => `
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background-color:#f3f4f6;font-family:Segoe UI,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f3f4f6;padding:32px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
            <tr>
              <td style="background-color:${accentColor};padding:28px 36px;">
                <span style="color:#ffffff;font-size:20px;font-weight:700;letter-spacing:0.3px;">${escapeHtml(companyName || 'Hiring Team')}</span>
              </td>
            </tr>
            <tr>
              <td style="padding:36px;">
                <h1 style="margin:0 0 18px 0;font-size:20px;color:#111827;">${escapeHtml(headline)}</h1>
                <div style="font-size:15px;line-height:1.65;color:#374151;">
                  ${bodyHtml}
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 36px;border-top:1px solid #e5e7eb;">
                <p style="margin:0;font-size:12px;color:#9ca3af;">
                  This email was sent by ${escapeHtml(companyName || 'the hiring team')} via CareerAI regarding your job application. Please do not share sensitive personal information over email unless you are certain of the sender's identity.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;

const paragraph = (text) => `<p style="margin:0 0 14px 0;">${text}</p>`;

const infoBox = (rows, accentColor) => `
  <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:18px 0;background-color:#f9fafb;border-left:4px solid ${accentColor};border-radius:6px;">
    <tr><td style="padding:16px 18px;">
      ${rows.map(([label, value]) => `
        <div style="margin-bottom:8px;">
          <span style="display:inline-block;min-width:120px;font-size:12px;font-weight:700;color:#6b7280;text-transform:uppercase;letter-spacing:0.4px;">${escapeHtml(label)}</span>
          <span style="font-size:14px;color:#111827;font-weight:600;">${value}</span>
        </div>`).join('')}
    </td></tr>
  </table>
`;

// ─── Template builders ──────────────────────────────────────────────────────
// Each returns { subject, html, text }. `data` = {
//   candidateName, companyName, jobTitle, interviewDate, meetingLink,
//   customSubject, customMessage
// }

const buildShortlisted = (data) => {
  const { candidateName, companyName, jobTitle } = data;
  const subject = `You've been shortlisted for ${jobTitle} at ${companyName}`;
  const bodyHtml = [
    paragraph(`Dear ${escapeHtml(candidateName)},`),
    paragraph(`Great news! Your application for the <strong>${escapeHtml(jobTitle)}</strong> position at <strong>${escapeHtml(companyName)}</strong> has been reviewed, and we're pleased to let you know that you've been <strong>shortlisted</strong> for the next stage of our hiring process.`),
    infoBox([
      ['Job Title', escapeHtml(jobTitle)],
      ['Company', escapeHtml(companyName)],
      ['Status', 'Shortlisted'],
    ], '#0d9488'),
    paragraph(`Our team will be in touch shortly with the next steps, which may include an interview invitation. In the meantime, feel free to reply to this email if you have any questions.`),
    paragraph(`Thank you for your interest in joining ${escapeHtml(companyName)} — we look forward to speaking with you soon.`),
    paragraph(`Best regards,<br/>${escapeHtml(companyName)} Hiring Team`),
  ].join('');
  const text = `Dear ${candidateName},\n\nGreat news! Your application for the ${jobTitle} position at ${companyName} has been reviewed, and you've been shortlisted for the next stage of our hiring process.\n\nOur team will be in touch shortly with next steps.\n\nBest regards,\n${companyName} Hiring Team`;
  const html = wrapTemplate({ accentColor: '#0d9488', headline: "You're shortlisted! 🎉", bodyHtml, companyName });
  return { subject, html, text };
};

const buildInterview = (data) => {
  const { candidateName, companyName, jobTitle, interviewDate, meetingLink } = data;
  const formattedDate = formatInterviewDate(interviewDate);
  const subject = `Interview Invitation — ${jobTitle} at ${companyName}`;
  const infoRows = [
    ['Job Title', escapeHtml(jobTitle)],
    ['Company', escapeHtml(companyName)],
  ];
  if (formattedDate) infoRows.push(['Interview Date', escapeHtml(formattedDate)]);
  if (meetingLink) infoRows.push(['Meeting Link', `<a href="${escapeHtml(meetingLink)}" style="color:#2563eb;">${escapeHtml(meetingLink)}</a>`]);

  const bodyHtml = [
    paragraph(`Dear ${escapeHtml(candidateName)},`),
    paragraph(`Congratulations! We were impressed by your application for the <strong>${escapeHtml(jobTitle)}</strong> position at <strong>${escapeHtml(companyName)}</strong>, and we would like to invite you to an interview.`),
    infoBox(infoRows, '#2563eb'),
    meetingLink
      ? paragraph(`Please join the interview using the meeting link above at the scheduled time. We recommend joining a few minutes early to test your audio and video.`)
      : paragraph(`We will follow up shortly with the meeting details (location or video call link). If you have any scheduling conflicts, please let us know as soon as possible.`),
    paragraph(`If the proposed time doesn't work for you, simply reply to this email and we'll find an alternative.`),
    paragraph(`We look forward to speaking with you!`),
    paragraph(`Best regards,<br/>${escapeHtml(companyName)} Hiring Team`),
  ].join('');
  const text = `Dear ${candidateName},\n\nWe would like to invite you to an interview for the ${jobTitle} position at ${companyName}.\n${formattedDate ? `\nInterview Date: ${formattedDate}` : ''}${meetingLink ? `\nMeeting Link: ${meetingLink}` : ''}\n\nWe look forward to speaking with you!\n\nBest regards,\n${companyName} Hiring Team`;
  const html = wrapTemplate({ accentColor: '#2563eb', headline: 'Interview Invitation 📅', bodyHtml, companyName });
  return { subject, html, text };
};

const buildRejected = (data) => {
  const { candidateName, companyName, jobTitle } = data;
  const subject = `Update on your application for ${jobTitle} at ${companyName}`;
  const bodyHtml = [
    paragraph(`Dear ${escapeHtml(candidateName)},`),
    paragraph(`Thank you for taking the time to apply for the <strong>${escapeHtml(jobTitle)}</strong> position at <strong>${escapeHtml(companyName)}</strong>, and for your interest in joining our team.`),
    paragraph(`After careful consideration, we've decided to move forward with other candidates whose experience more closely matches our current requirements for this role. This was a difficult decision given the strength of our applicant pool.`),
    paragraph(`We genuinely appreciate the effort you put into your application, and we encourage you to apply for future openings at ${escapeHtml(companyName)} that match your skills and experience.`),
    paragraph(`We wish you the very best in your job search and future career.`),
    paragraph(`Best regards,<br/>${escapeHtml(companyName)} Hiring Team`),
  ].join('');
  const text = `Dear ${candidateName},\n\nThank you for applying for the ${jobTitle} position at ${companyName}. After careful consideration, we've decided to move forward with other candidates at this time.\n\nWe wish you the best in your job search.\n\nBest regards,\n${companyName} Hiring Team`;
  const html = wrapTemplate({ accentColor: '#6b7280', headline: 'Application Update', bodyHtml, companyName });
  return { subject, html, text };
};

const buildCustom = (data) => {
  const { candidateName, companyName, jobTitle, customSubject, customMessage } = data;
  const subject = customSubject && customSubject.trim()
    ? customSubject.trim()
    : `A message from ${companyName} regarding ${jobTitle}`;

  // Preserve the sender's line breaks/paragraphs; still merge-field the greeting.
  const messageHtml = escapeHtml(customMessage || '').split(/\n{2,}/).map((p) => paragraph(p.replace(/\n/g, '<br/>'))).join('');

  const bodyHtml = [
    paragraph(`Dear ${escapeHtml(candidateName)},`),
    messageHtml || paragraph('(No message provided.)'),
    paragraph(`Best regards,<br/>${escapeHtml(companyName)} Hiring Team`),
  ].join('');
  const text = `Dear ${candidateName},\n\n${customMessage || ''}\n\nBest regards,\n${companyName} Hiring Team`;
  const html = wrapTemplate({ accentColor: '#7c3aed', headline: subject, bodyHtml, companyName });
  return { subject, html, text };
};

const TEMPLATE_BUILDERS = {
  shortlisted: buildShortlisted,
  interview: buildInterview,
  rejected: buildRejected,
  custom: buildCustom,
};

// Builds { subject, html, text } for a given email type without sending —
// used both by the "send" endpoint and by a preview endpoint if needed.
const renderEmail = (type, data) => {
  const builder = TEMPLATE_BUILDERS[type];
  if (!builder) throw new Error(`Unknown email type: ${type}`);
  return builder(data);
};

// Sends the email and returns { success, info } or { success:false, error }.
const sendMail = async ({ to, subject, html, text }) => {
  const transporter = getTransporter();
  try {
    const info = await transporter.sendMail({
      from: FROM_ADDRESS(),
      to,
      subject,
      html,
      text,
    });
    if (!isSmtpConfigured()) {
      // eslint-disable-next-line no-console
      console.log(`📧 [DRY RUN — no SMTP configured] Email to ${to}: "${subject}"`);
    }
    return { success: true, info };
  } catch (error) {
    return { success: false, error: error.message || 'Failed to send email' };
  }
};

module.exports = {
  renderEmail,
  sendMail,
  isSmtpConfigured,
  formatInterviewDate,
};
