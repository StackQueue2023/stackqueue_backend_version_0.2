const ContactMessage = require('../models/ContactMessage');
const SiteVisit = require('../models/SiteVisit');
const { sendEnquiryNotificationToAdmin, sendEnquiryReplyToStudent } = require('../services/emailService');

function parseUserAgent(ua = '') {
  const s = String(ua || '');
  let browser = 'Unknown';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\//i.test(s) || /Opera/i.test(s)) browser = 'Opera';
  else if (/Chrome\//i.test(s) && !/Edg\//i.test(s)) browser = 'Chrome';
  else if (/Safari\//i.test(s) && !/Chrome\//i.test(s)) browser = 'Safari';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';

  let os = 'Unknown';
  if (/Windows NT/i.test(s)) os = 'Windows';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Mac OS X/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  let deviceType = 'Desktop';
  if (/bot|crawl|spider|slurp|lighthouse/i.test(s)) deviceType = 'Bot';
  else if (/iPad|Tablet/i.test(s)) deviceType = 'Tablet';
  else if (/Mobile|Android|iPhone/i.test(s)) deviceType = 'Mobile';

  return { browser, os, deviceType };
}

// POST /api/contact (Public inquiry submission + instant Admin email)
exports.submitContactMessage = async (req, res) => {
  try {
    const { name, email, phone, subject, message, sourcePage, enquiryType, itemTitle, domainName } = req.body;

    if (!name || !email || !message) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, and message are required.'
      });
    }

    const finalSubject = (subject && subject.trim()) || 'Course & Admissions Enquiry';
    const contact = await ContactMessage.create({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      phone: phone ? phone.trim() : '',
      subject: finalSubject,
      enquiryType: enquiryType ? String(enquiryType).trim() : 'General Enquiry',
      itemTitle: itemTitle ? String(itemTitle).trim() : '',
      domainName: domainName ? String(domainName).trim() : '',
      message: message.trim()
    });

    // Send immediate email alert to Admin (awaited so Vercel serverless completes delivery before exit)
    await sendEnquiryNotificationToAdmin({
      name: contact.name,
      email: contact.email,
      phone: contact.phone,
      subject: contact.subject,
      enquiryType: contact.enquiryType,
      itemTitle: contact.itemTitle,
      domainName: contact.domainName,
      message: contact.message,
      sourcePage: sourcePage || 'Website'
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      message: 'Thank you for reaching out! Our admissions & academic team has been notified and will contact you shortly.',
      data: contact
    });
  } catch (error) {
    console.error('Contact submission error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/contact/admin/messages (Admin only)
exports.getContactMessages = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = {};
    if (status && status !== 'ALL') {
      filter.status = status;
    }

    const messages = await ContactMessage.find(filter).sort({ createdAt: -1 });
    const totalCount = await ContactMessage.countDocuments();
    const unreadCount = await ContactMessage.countDocuments({ status: 'UNREAD' });

    return res.json({
      success: true,
      data: messages,
      counts: {
        total: totalCount,
        unread: unreadCount
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PATCH /api/contact/admin/messages/:id (Update status or reply)
exports.updateContactMessage = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, adminReply, forceResend } = req.body;

    const message = await ContactMessage.findById(id);
    if (!message) {
      return res.status(404).json({ success: false, message: 'Message not found' });
    }

    const trimmedReply = adminReply !== undefined ? String(adminReply).trim() : '';

    if (trimmedReply) {
      // Prevent duplicate email delivery if this exact reply was already emailed
      if (message.replyEmailSent && message.lastEmailedReplyText === trimmedReply && !forceResend) {
        if (message.status !== 'REPLIED') {
          message.status = 'REPLIED';
          await message.save();
        }
        return res.json({
          success: true,
          emailSent: true,
          alreadySent: true,
          message: 'Reply saved and email sent successfully.',
          data: message
        });
      }

      // Preserve admin reply in DB before attempting delivery (do NOT mark REPLIED yet)
      message.adminReply = trimmedReply;
      if (message.status === 'UNREAD') message.status = 'READ';

      try {
        const delivery = await sendEnquiryReplyToStudent({
          toEmail: message.email,
          studentName: message.name,
          subject: message.subject,
          originalMessage: message.message,
          adminReply: trimmedReply
        });

        message.status = 'REPLIED';
        message.repliedAt = new Date();
        message.replyEmailSent = true;
        message.replyEmailError = '';
        message.replyEmailMessageId = delivery?.messageId || '';
        message.lastEmailedReplyText = trimmedReply;
        await message.save();

        return res.json({
          success: true,
          emailSent: true,
          message: 'Reply saved and email sent successfully.',
          data: message
        });
      } catch (smtpError) {
        message.replyEmailSent = false;
        message.replyEmailError = smtpError.message || 'SMTP delivery failed.';
        await message.save();

        return res.status(502).json({
          success: false,
          emailSent: false,
          replySaved: true,
          message: `Reply saved, but email delivery failed: ${smtpError.message}`,
          error: smtpError.message,
          data: message
        });
      }
    }

    if (status) message.status = status;
    await message.save();
    return res.json({
      success: true,
      emailSent: false,
      message: 'Message status updated.',
      data: message
    });
  } catch (error) {
    console.error('[updateContactMessage Error]:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE /api/contact/admin/messages/:id
exports.deleteContactMessage = async (req, res) => {
  try {
    const { id } = req.params;
    const message = await ContactMessage.findByIdAndDelete(id);
    if (!message) {
      return res.status(404).json({ success: false, message: 'Message not found' });
    }
    return res.json({ success: true, message: 'Message deleted successfully' });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// In-memory IP -> { city, region, country } cache to avoid repeated lookups
const geoCache = new Map();

function formatCountryName(codeOrName = '') {
  const s = String(codeOrName || '').trim();
  if (!s) return '';
  if (s.length === 2) {
    try {
      const dn = new Intl.DisplayNames(['en'], { type: 'region' });
      return dn.of(s.toUpperCase()) || s;
    } catch {
      return s;
    }
  }
  return s;
}

async function resolveVisitorLocation(req, ipAddress) {
  const vercelCity = req.headers['x-vercel-ip-city'] ? decodeURIComponent(req.headers['x-vercel-ip-city']) : '';
  const vercelRegion = req.headers['x-vercel-ip-country-region'] ? decodeURIComponent(req.headers['x-vercel-ip-country-region']) : '';
  const vercelCountry = formatCountryName(req.headers['x-vercel-ip-country'] || req.headers['cf-ipcountry'] || '');

  if (vercelCity || vercelCountry) {
    return {
      city: [vercelCity, vercelRegion].filter(Boolean).join(', '),
      country: vercelCountry
    };
  }

  const cleanIp = String(ipAddress || '').replace(/^::ffff:/, '').trim();
  const isPrivate = !cleanIp || cleanIp === 'Unknown' || cleanIp === '127.0.0.1' || cleanIp === '::1' ||
    cleanIp.startsWith('192.168.') || cleanIp.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(cleanIp);

  if (isPrivate) {
    return { city: 'Localhost (Dev)', country: 'Local Network' };
  }

  if (geoCache.has(cleanIp)) {
    return geoCache.get(cleanIp);
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const resp = await fetch(`http://ip-api.com/json/${encodeURIComponent(cleanIp)}?fields=status,city,regionName,country`, {
      signal: controller.signal
    });
    clearTimeout(timer);
    if (resp.ok) {
      const geo = await resp.json();
      if (geo && geo.status === 'success') {
        const resolved = {
          city: [geo.city, geo.regionName].filter(Boolean).join(', '),
          country: geo.country || ''
        };
        geoCache.set(cleanIp, resolved);
        return resolved;
      }
    }
  } catch {
    // Silent fallback if geo service is unreachable
  }

  return { city: '', country: '' };
}

// POST /api/contact/visit (Public lightweight site visitor tracker)
exports.trackSiteVisit = async (req, res) => {
  try {
    const { sessionId, pagePath, pageTitle, referrer, userId, userName, userEmail, userRole } = req.body || {};
    const safeSession = String(sessionId || '').trim().slice(0, 100);
    if (!safeSession) {
      return res.status(400).json({ success: false, message: 'sessionId is required' });
    }

    const rawIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || 'Unknown';
    const ipAddress = String(rawIp).split(',')[0].replace(/^::ffff:/, '').trim();
    const ua = req.headers['user-agent'] || '';
    const { browser, os, deviceType } = parseUserAgent(ua);
    const { city, country } = await resolveVisitorLocation(req, ipAddress);
    const cleanPath = String(pagePath || '/').slice(0, 200);

    const update = {
      $set: {
        ipAddress,
        pagePath: cleanPath,
        pageTitle: String(pageTitle || '').slice(0, 160),
        referrer: String(referrer || 'Direct').slice(0, 250),
        browser,
        os,
        deviceType,
        userAgent: ua.slice(0, 300),
        country,
        city,
        lastActiveAt: new Date(),
        ...(userId ? { userId } : {}),
        ...(userName ? { userName: String(userName).slice(0, 100) } : {}),
        ...(userEmail ? { userEmail: String(userEmail).slice(0, 120) } : {}),
        ...(userRole ? { userRole: String(userRole).slice(0, 30) } : {})
      },
      $inc: { pageViews: 1 },
      $addToSet: { pagesVisited: cleanPath }
    };

    await SiteVisit.findOneAndUpdate(
      { sessionId: safeSession },
      update,
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    return res.json({ success: true });
  } catch (error) {
    console.error('trackSiteVisit error:', error);
    return res.status(500).json({ success: false, message: 'Failed to track visit' });
  }
};

// GET /api/contact/admin/visitors (Admin: Latest 30 or last 3 months visitor history)
exports.getSiteVisitors = async (req, res) => {
  try {
    const mode = String(req.query?.mode || 'latest').toLowerCase();
    const isHistoryMode = mode === 'all' || mode === '3months';
    const now = Date.now();
    const fiveMinsAgo = new Date(now - 5 * 60 * 1000);
    const threeMonthsAgo = new Date(now - 90 * 24 * 60 * 60 * 1000);
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const historyQuery = isHistoryMode ? { lastActiveAt: { $gte: threeMonthsAgo } } : {};
    const visitorsPromise = isHistoryMode
      ? SiteVisit.find(historyQuery).sort({ lastActiveAt: -1 }).lean()
      : SiteVisit.find().sort({ lastActiveAt: -1 }).limit(30).lean();

    const [onlineNow, todayVisitors, totalVisitors, visitors] = await Promise.all([
      SiteVisit.countDocuments({ lastActiveAt: { $gte: fiveMinsAgo } }),
      SiteVisit.countDocuments({ lastActiveAt: { $gte: startOfToday } }),
      SiteVisit.countDocuments(),
      visitorsPromise
    ]);

    const enriched = visitors.map(v => ({
      ...v,
      isOnline: v.lastActiveAt && new Date(v.lastActiveAt) >= fiveMinsAgo
    }));

    return res.json({
      success: true,
      data: {
        onlineNow,
        todayVisitors,
        totalVisitors,
        visitors: enriched
      }
    });
  } catch (error) {
    console.error('getSiteVisitors error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
