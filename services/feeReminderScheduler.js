const mongoose = require('mongoose');
const FeePlan = require('../models/FeePlan');
const MonthlyInstallment = require('../models/MonthlyInstallment');
const PaymentTransaction = require('../models/PaymentTransaction');
const StudentProfile = require('../models/StudentProfile');
const User = require('../models/User');
const Course = require('../models/Course');
const Notification = require('../models/Notification');
const {
  sendPaymentNotification,
  sendMonthlyStudentReminder
} = require('./paymentNotificationService');

let schedulerTimer = null;
let initialDelayTimer = null;
let isProcessing = false;

/**
 * Returns { year, month (1-12), day (1-31) } in Asia/Kolkata timezone.
 */
function getISTDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date).split('-');
  return {
    year: Number(parts[0]),
    month: Number(parts[1]),
    day: Number(parts[2])
  };
}

/**
 * Returns the last calendar day of (year, month 1-12) at 12:00 UTC (17:30 IST).
 * Handles 28/29 Feb leap years, 30, and 31 automatically.
 */
function getMonthEndDate(year, month) {
  return new Date(Date.UTC(year, month, 0, 12, 0, 0));
}

/**
 * Returns the 2nd calendar day of (year, month 1-12) at 12:00 UTC (17:30 IST).
 */
function get2ndOfMonthDate(year, month) {
  return new Date(Date.UTC(year, month - 1, 2, 12, 0, 0));
}

/**
 * Returns the 2nd calendar day of the month following (year, month 1-12).
 */
function getNextMonth2ndDate(year, month) {
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return get2ndOfMonthDate(nextYear, nextMonth);
}

/**
 * Sequential Monthly Billing, Carry-Forward & 2nd-of-Month Reminder Engine (Asia/Kolkata)
 */
async function checkAndSendFeeReminders() {
  if (mongoose.connection.readyState !== 1) {
    return { skipped: true, reason: 'MongoDB disconnected' };
  }
  if (isProcessing) {
    return { skipped: true, reason: 'Previous check still processing' };
  }
  isProcessing = true;

  try {
    const now = new Date();
    const ist = getISTDateParts(now);
    const currentCycle = `${ist.year}-${String(ist.month).padStart(2, '0')}`;

    const studentProfiles = await StudentProfile.find({
      studentType: { $in: ['LMS', 'BOTH'] },
      collegeId: null
    }).populate('userId').populate('enrolledCourseId');

    const results = {
      processedPlans: 0,
      carriedForwardCount: 0,
      remindersSent: 0,
      remindersFailed: 0,
      newInstallmentsCreated: 0
    };

    const profileByUserId = new Map();
    for (const p of studentProfiles) {
      if (p.userId && p.userId.role === 'student' && p.userId.isActive !== false) {
        if (p.userId.studentCategory === 'TRAINING_TEMPORARY' || p.userId.studentType === 'COLLEGE_TRAINING') continue;
        profileByUserId.set(String(p.userId._id), p);
      }
    }

    const activeFeePlans = await FeePlan.find({
      studentId: { $in: Array.from(profileByUserId.keys()) },
      category: 'Courses',
      status: 'Active',
      isDummy: { $ne: true }
    });

    for (const feePlan of activeFeePlans) {
      const profile = profileByUserId.get(String(feePlan.studentId));
      const user = profile?.userId;
      if (!user) continue;

      const verifiedTxns = await PaymentTransaction.find({ feePlanId: feePlan._id, status: 'Verified' }).select('amount').lean();
      const verifiedPaid = verifiedTxns.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
      const totalAgreed = Number(feePlan.totalAgreedFee || 0);
      const remainingBalance = totalAgreed > 0 ? Math.max(0, totalAgreed - verifiedPaid) : Number(feePlan.remainingBalance || 0);
      if (remainingBalance <= 0 || feePlan.paymentStatus === 'Paid') {
        await MonthlyInstallment.updateMany(
          { feePlanId: feePlan._id, status: { $in: ['Pending', 'Unpaid', 'Partially Paid', 'Carried Forward'] } },
          { status: 'Stopped' }
        );
        continue;
      }

      results.processedPlans++;
      const monthlyFee = Math.min(feePlan.monthlyInstallmentAmount || profile.monthlyFee || 2000, remainingBalance);

      // Find the SINGLE active pending/carried-forward installment for this enrollment
      let activeInstallment = await MonthlyInstallment.findOne({
        feePlanId: feePlan._id,
        isDummy: { $ne: true },
        status: { $in: ['Pending', 'Partially Paid', 'Unpaid', 'Carried Forward'] }
      }).sort({ installmentNumber: 1 });

      // If no pending installment exists at all, create ONLY the current month's installment if none paid this cycle
      if (!activeInstallment && monthlyFee > 0) {
        const latestInstallment = await MonthlyInstallment.findOne({
          feePlanId: feePlan._id
        }).sort({ installmentNumber: -1 });

        const nextNum = latestInstallment ? latestInstallment.installmentNumber + 1 : 1;
        const dueDate = getMonthEndDate(ist.year, ist.month);
        const instCount = await MonthlyInstallment.countDocuments();
        const installmentId = `INST-${feePlan.studentCode || user.studentId || 'STU'}-${String(nextNum).padStart(2, '0')}-${instCount + 1}`;

        activeInstallment = await MonthlyInstallment.findOneAndUpdate(
          { feePlanId: feePlan._id, installmentNumber: nextNum },
          {
            $setOnInsert: {
              installmentId,
              feePlanId: feePlan._id,
              studentId: user._id,
              studentName: user.name,
              studentCode: feePlan.studentCode || user.studentId || 'STU1001',
              category: 'Courses',
              programName: feePlan.programName,
              courseId: feePlan.courseId,
              domain: feePlan.domain || '',
              installmentNumber: nextNum,
              dueDate,
              principalAmount: monthlyFee,
              principalPaid: 0,
              status: 'Pending',
              isDummy: false
            }
          },
          { upsert: true, new: true }
        );
        results.newInstallmentsCreated++;
      }

      if (!activeInstallment || activeInstallment.status === 'Paid') continue;

      const pendingAmount = Math.max(0, (activeInstallment.principalAmount || 0) - (activeInstallment.principalPaid || 0));
      if (pendingAmount <= 0) continue;

      // CARRY-FORWARD RULE:
      // If the installment's due month is strictly earlier than current IST month, carry forward the SAME installment
      const dueParts = getISTDateParts(new Date(activeInstallment.dueDate));
      const isPastMonth = dueParts.year < ist.year || (dueParts.year === ist.year && dueParts.month < ist.month);

      if (isPastMonth) {
        const prevMonthStr = `${dueParts.year}-${String(dueParts.month).padStart(2, '0')}`;
        activeInstallment.dueDate = get2ndOfMonthDate(ist.year, ist.month);
        activeInstallment.status = 'Carried Forward';
        activeInstallment.carriedForwardFromMonth = prevMonthStr;
        await activeInstallment.save();
        results.carriedForwardCount++;
      }

      // 2ND-OF-MONTH EMAIL REMINDER RULE (Asia/Kolkata day === 2):
      if (ist.day === 2 && activeInstallment.lastReminderCycle !== currentCycle) {
        const log = await sendMonthlyStudentReminder({
          student: user,
          installment: activeInstallment,
          feePlan
        });

        if (log && log.status === 'Sent') {
          activeInstallment.lastReminderCycle = currentCycle;
          activeInstallment.lastReminderDate = now;
          activeInstallment.reminderCount = (activeInstallment.reminderCount || 0) + 1;
          await activeInstallment.save();

          await Notification.create({
            userId: user._id,
            title: 'Monthly Fee Payment Reminder',
            message: `Installment #${activeInstallment.installmentNumber} of ₹${pendingAmount.toLocaleString('en-IN')} for ${feePlan.programName} is due.`,
            type: 'fee_reminder'
          });

          results.remindersSent++;
        } else {
          results.remindersFailed++;
        }
      }
    }

    return results;
  } catch (error) {
    if (mongoose.connection.readyState === 1) {
      console.error('Error in checkAndSendFeeReminders:', error);
    }
    throw error;
  } finally {
    isProcessing = false;
  }
}

/**
 * Sequential next-month installment generator:
 * Called ONLY after an installment is genuinely verified as Paid and remaining balance > 0.
 * Schedules the next installment for the 2nd of the following month.
 */
async function generateNextMonthInstallment(feePlanId, completedInstallmentNumber, completedDueDate, remainingPlanBalance = null) {
  if (mongoose.connection.readyState !== 1) return null;
  try {
    const feePlan = await FeePlan.findById(feePlanId);
    if (!feePlan || feePlan.status !== 'Active' || feePlan.paymentStatus === 'Paid') return null;

    const verifiedTxns = await PaymentTransaction.find({ feePlanId: feePlan._id, status: 'Verified' }).select('amount').lean();
    const verifiedPaid = verifiedTxns.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
    const totalAgreed = Number(feePlan.totalAgreedFee || 0);
    const dbRemaining = totalAgreed > 0 ? Math.max(0, totalAgreed - verifiedPaid) : 0;

    const remBalance = remainingPlanBalance !== null
      ? Math.min(Number(remainingPlanBalance), totalAgreed > 0 ? dbRemaining : Number(remainingPlanBalance))
      : dbRemaining;

    if (remBalance <= 0) return null;

    // Ensure no other active pending installment already exists for this FeePlan
    const existingPending = await MonthlyInstallment.findOne({
      feePlanId,
      status: { $in: ['Pending', 'Partially Paid', 'Unpaid', 'Carried Forward'] }
    });
    if (existingPending) return existingPending;

    const nextNumber = completedInstallmentNumber + 1;
    const baseParts = getISTDateParts(completedDueDate ? new Date(completedDueDate) : new Date());
    const nextDueDate = getNextMonth2ndDate(baseParts.year, baseParts.month);
    const nextAmount = Math.min(feePlan.monthlyInstallmentAmount || 2000, remBalance);

    const instCount = await MonthlyInstallment.countDocuments();
    const installmentId = `INST-${feePlan.studentCode || 'STU'}-${String(nextNumber).padStart(2, '0')}-${instCount + 1}`;

    const newInstallment = await MonthlyInstallment.findOneAndUpdate(
      { feePlanId: feePlan._id, installmentNumber: nextNumber },
      {
        $setOnInsert: {
          installmentId,
          feePlanId: feePlan._id,
          studentId: feePlan.studentId,
          studentName: feePlan.studentName,
          studentCode: feePlan.studentCode,
          category: feePlan.category || 'Courses',
          programName: feePlan.programName,
          courseId: feePlan.courseId,
          domain: feePlan.domain,
          installmentNumber: nextNumber,
          dueDate: nextDueDate,
          principalAmount: nextAmount,
          principalPaid: 0,
          status: 'Pending',
          isDummy: false
        }
      },
      { upsert: true, new: true }
    );

    return newInstallment;
  } catch (err) {
    if (mongoose.connection.readyState === 1) {
      console.error('generateNextMonthInstallment error:', err);
    }
    return null;
  }
}

function initFeeReminderScheduler() {
  if (schedulerTimer) return;
  if (mongoose.connection.readyState !== 1) {
    console.log('[Scheduler] Monthly Fee Reminder Engine skipped: MongoDB is not connected.');
    return;
  }

  initialDelayTimer = setTimeout(() => {
    initialDelayTimer = null;
    checkAndSendFeeReminders().catch(err => {
      if (mongoose.connection.readyState === 1) console.error('Initial fee reminder check error:', err);
    });
  }, 10000);

  schedulerTimer = setInterval(() => {
    checkAndSendFeeReminders().catch(err => {
      if (mongoose.connection.readyState === 1) console.error('Scheduled fee reminder check error:', err);
    });
  }, 6 * 60 * 60 * 1000);

  console.log('[Scheduler] Sequential Monthly Fee & 2nd-of-Month Reminder Engine initialized.');
}

function stopFeeReminderScheduler() {
  if (initialDelayTimer) {
    clearTimeout(initialDelayTimer);
    initialDelayTimer = null;
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

module.exports = {
  initFeeReminderScheduler,
  stopFeeReminderScheduler,
  checkAndSendFeeReminders,
  generateNextMonthInstallment,
  getISTDateParts,
  getMonthEndDate,
  get2ndOfMonthDate,
  getNextMonth2ndDate
};
