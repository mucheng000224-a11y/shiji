export const MAX_ATTEMPTS = 3;

export function readReminder(store,userId,day) {
  return store.one('SELECT status,attempts,nextAttempt FROM outbox WHERE userId=? AND day=?',userId,day);
}

export function isReminderEligible(job,time) {
  return !job || (job.status==='failed' && job.attempts<MAX_ATTEMPTS && job.nextAttempt<=+time);
}

export function claimReminder(store,userId,day,time) {
  return store.transaction(()=>{
    const current=readReminder(store,userId,day);
    if(!isReminderEligible(current,time))return 0;
    store.run(`INSERT INTO outbox(userId,day,status,attempts) VALUES(?,?,'sending',1)
      ON CONFLICT(userId,day) DO UPDATE SET status='sending',attempts=attempts+1,nextAttempt=0`,userId,day);
    return (current?.attempts??0)+1;
  });
}
