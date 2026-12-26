const crypto = require('crypto');
const PaymentReminderLog = require('../models/PaymentReminderLog');
const StudentProfile = require('../models/StudentProfile');
const { sendGenericEmail } = require('./emailService');

/**
 * Payment Notification Service — Real SMTP Email Delivery + Persistent Delivery Logs
 */
async function sendPaymentNotification({
  recipientEmail,
  recipientName,
  recipientType = 'Student',
  category = 'Courses',
  programName,
  reminderType,
  amountDue,
  principalDue,
  lateFeeDue = 0,
  dueDate,
  overdueDays = 0,
  installmentId = null,
  feePlanId = null,
  studentId = null,
  tutorId = null,
  subject,
  messageBody,
  htmlBody = null,
  isDummy = false
}) {
  if (studentId) {
    const sp = await StudentProfile.findOne({ userId: studentId }).select('studentCategory studentType').lean();
    if (sp && (sp.studentCategory === 'TRAINING_TEMPORARY' || sp.studentType === 'TRAINING_TEMPORARY')) {
      return null;
    }
  }

  const reminderId = `REM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  let deliveryStatus = 'Sent';
  let errorMessage = '';
  let messageId = '';

  const html = htmlBody || `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #1e3a8a; margin-top: 0;">STACK QUEUE — Fee Payment Notification</h2>
      <p style="white-space: pre-line; color: #334155; font-size: 14px; line-height: 1.6;">${String(messageBody || '').replace(/</g, '&lt;')}</p>
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
      <p style="font-size: 12px; color: #64748b;">STACK QUEUE Accounts &amp; Finance Division</p>
    </div>
  `;

  try {
    const result = await sendGenericEmail({
      toEmail: recipientEmail,
      subject,
      text: messageBody,
      html
    });
    messageId = result?.messageId || '';
  } catch (smtpErr) {
    deliveryStatus = 'Failed';
    errorMessage = smtpErr.message || 'SMTP delivery failed';
    console.error(`[Payment Reminder SMTP Error] To=${recipientEmail}:`, errorMessage);
  }

  try {
    const logEntry = await PaymentReminderLog.create({
      reminderId,
      installmentId,
      feePlanId,
      studentId,
      tutorId,
      recipientEmail: recipientEmail || 'unknown@stackqueue.in',
      recipientName,
      recipientType,
      category,
      programName,
      reminderType,
      amountDue: amountDue || 0,
      principalDue: principalDue || 0,
      lateFeeDue: lateFeeDue || 0,
      dueDate,
      overdueDays,
      status: deliveryStatus,
      errorMessage,
      messageId,
      subject,
      messageBody: messageBody || `Notification for ${reminderType} regarding ${programName}.`,
      isDummy: Boolean(isDummy)
    });

    return logEntry;
  } catch (err) {
    console.error('Error saving PaymentReminderLog:', err.message);
    return null;
  }
}

async function sendMonthlyStudentReminder({ student, installment, feePlan }) {
  const portalBase = (process.env.CLIENT_URL || 'https://stackqueue.in').replace(/\/$/, '');
  const paymentPortalUrl = `${portalBase}/#/student/payments`;
  const dueDateStr = new Date(installment.dueDate).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata'
  });
  const pDue = Math.max(0, (installment.principalAmount || 0) - (installment.principalPaid || 0));
  const studentCode = student.studentId || feePlan.studentCode || '';
  const instNum = installment.installmentNumber || 1;

  const subject = `[STACK QUEUE] Monthly Fee Reminder — Installment #${instNum} (${feePlan.programName})`;
  const messageBody = [
    `Dear ${student.name || feePlan.studentName},`,
    '',
    `This is your monthly payment reminder from STACK QUEUE.`,
    '',
    `Student Name: ${student.name || feePlan.studentName}`,
    `Student ID: ${studentCode}`,
    `Course Name: ${feePlan.programName}`,
    `Installment Number: #${instNum}`,
    `Outstanding Amount: ₹${pDue.toLocaleString('en-IN')}`,
    `Payment Due Date: ${dueDateStr}`,
    `Student Payment Portal: ${paymentPortalUrl}`,
    '',
    `Please complete your payment before the due date.`,
    '',
    `Thank you,`,
    `STACK QUEUE Accounts & Finance Division`
  ].join('\n');

  return sendPaymentNotification({
    recipientEmail: student.email || feePlan.studentEmail,
    recipientName: student.name || feePlan.studentName,
    recipientType: 'Student',
    category: feePlan.category || 'Courses',
    programName: feePlan.programName,
    reminderType: 'Monthly 2nd Reminder',
    amountDue: pDue,
    principalDue: pDue,
    dueDate: installment.dueDate,
    overdueDays: installment.overdueDays || 0,
    installmentId: installment._id,
    feePlanId: feePlan._id,
    studentId: student._id || feePlan.studentId,
    subject,
    messageBody,
    isDummy: false
  });
}

async function sendPaymentReceiptNotification({ receipt, student, transaction }) {
  const portalBase = (process.env.CLIENT_URL || 'https://stackqueue.in').replace(/\/$/, '');
  const paymentPortalUrl = `${portalBase}/#/student/payments`;
  const subject = `[STACK QUEUE] Official Payment Receipt #${receipt.receiptNumber} — ₹${Number(receipt.amountReceived || 0).toLocaleString('en-IN')}`;
  const messageBody = [
    `Dear ${student.name || receipt.studentName},`,
    '',
    `We have verified your fee payment for ${receipt.programName}.`,
    `Receipt Number: ${receipt.receiptNumber}`,
    `Amount Paid: ₹${Number(receipt.amountReceived || 0).toLocaleString('en-IN')}`,
    `Remaining Principal: ₹${Number(receipt.remainingPrincipal || 0).toLocaleString('en-IN')}`,
    `Reference: ${transaction?.referenceId || receipt.paymentReference || 'N/A'}`,
    `View E-Receipt: ${paymentPortalUrl}`,
    '',
    `Thank you,`,
    `STACK QUEUE Accounts & Finance Division`
  ].join('\n');

  return sendPaymentNotification({
    recipientEmail: student.email || receipt.studentEmail,
    recipientName: student.name || receipt.studentName,
    recipientType: 'Student',
    category: receipt.category || 'Courses',
    programName: receipt.programName,
    reminderType: 'Payment Receipt',
    amountDue: receipt.remainingPrincipal || 0,
    principalDue: receipt.remainingPrincipal || 0,
    dueDate: receipt.nextDueDate || new Date(),
    installmentId: receipt.installmentId,
    feePlanId: receipt.feePlanId,
    studentId: receipt.studentId,
    subject,
    messageBody,
    isDummy: false
  });
}

module.exports = {
  sendPaymentNotification,
  sendMonthlyStudentReminder,
  sendPaymentReceiptNotification
};
