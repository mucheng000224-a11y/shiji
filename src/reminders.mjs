import {shanghaiToday, shanghaiTime} from './dates.mjs';
import {acceptedMail} from './mailer.mjs';
import {claimReminder,readReminder,isReminderEligible,MAX_ATTEMPTS} from './outbox.mjs';

const RETRY_DELAY = 5 * 60000;
const UNKNOWN_NOTICE = '上次提醒的邮件接收状态待确认；当天不会自动重发，可能少收到一次提醒。';

export function createReminderRunner({store, mailer, now, publicOrigin = null}) {
  let running = false;
  const pending = new Set();
  const status = {failedScans: 0, bookkeepingFailures: 0, lastSuccessfulScan: null, awaitingReview: 0};

  function persist(result) {
    const {userId, day, attempt, outcome, claimedAt, completedAt} = result;
    try {
      store.transaction(() => {
        // Keep a review hold in the original sending state so an older
        // reminder runner also skips it if the deployment is rolled back.
        const state = outcome === 'accepted' ? 'sent' : outcome === 'rejected' ? 'failed' : 'sending';
        const nextAttempt = outcome === 'unknown' ? -1 : state === 'failed' && attempt < MAX_ATTEMPTS
          ? +completedAt + RETRY_DELAY : 0;
        const updated = store.run("UPDATE outbox SET status=?,nextAttempt=? WHERE userId=? AND day=? AND status='sending' AND attempts=? AND nextAttempt=0",
          state, nextAttempt, userId, day, attempt);
        if (!updated.changes) return;
        if (state === 'sent') {
          store.run('UPDATE settings SET lastSentAt=?,lastError=NULL WHERE userId=? AND (lastSentAt IS NULL OR lastSentAt<=?)',
            claimedAt.toISOString(), userId, claimedAt.toISOString());
        } else {
          const notice = outcome === 'unknown' ? UNKNOWN_NOTICE : nextAttempt
            ? '邮件服务未接受提醒，将稍后重试。' : '邮件服务未接受提醒，今天已达到重试上限。';
          store.run('UPDATE settings SET lastError=? WHERE userId=? AND (lastSentAt IS NULL OR lastSentAt<=?)',
            notice, userId, claimedAt.toISOString());
        }
      });
      pending.delete(result);
    } catch {
      status.bookkeepingFailures++;
      pending.add(result);
    }
  }

  async function run() {
    if (running || !mailer.configured) return;
    running = true;
    let scanFailed = false;
    try {
      for (const result of [...pending]) persist(result);
      for (const {userId} of store.all('SELECT userId FROM settings WHERE enabled=1')) {
        try {
          const time = now(), day = shanghaiToday(time), clock = shanghaiTime(time);
          if (!isReminderEligible(readReminder(store,userId,day),time)) continue;
          // Re-read consent and the verified destination after yielding to another send.
          const recipient = store.one('SELECT u.email,s.time,s.daysBefore FROM users u JOIN settings s ON s.userId=u.id WHERE u.id=? AND u.verified=1 AND s.enabled=1', userId);
          if (!recipient?.email || clock < recipient.time) continue;
          const due = store.reminderItems(userId, day, recipient.daysBefore);
          if (!due.length) continue;
          const attempt=claimReminder(store,userId,day,time);
          if (!attempt) continue;
          let outcome = 'accepted';
          try {
            await acceptedMail(mailer, {to: recipient.email, subject: '食记 · 食品日期提醒',
              text: `以下是你记录的包装日期信息，请核对标签：\n${due.map(item => `${item.name}：${item.expiryDate}${item.daysLeft < 0 ? '（标签日期已过）' : item.daysLeft === 0 ? '（今天）' : `（剩余${item.daysLeft}天）`}`).join('\n')}\n此邮件仅提供库存与标签信息。${publicOrigin ? '\n' + publicOrigin + '/#attention' : ''}`});
          } catch (error) {
            outcome = error.outcome;
          }
          persist({userId, day, attempt, outcome, claimedAt: time, completedAt: now()});
        } catch {
          scanFailed = true;
        }
      }
      status.awaitingReview = store.one("SELECT COUNT(*) AS count FROM outbox WHERE status='sending'").count;
    } catch {
      scanFailed = true;
    } finally {
      if (scanFailed || pending.size) status.failedScans++;
      else status.lastSuccessfulScan = now().toISOString();
      running = false;
    }
  }

  return Object.assign(run, {status: () => ({...status})});
}
