'use strict';

// I am the progress engine. Progress is only a record of the work: a refused or repeated update returns false
// and never throws into the workflow that reported it.
const { randomUUID } = require('crypto');
const { ProgressStatuses: Status, FinishedStatuses, HeartbeatIntervalMs, StaleHeartbeatMs, StagePlans, CanViewOperation, ListViewableTypes } = require('../config/ProgressRules');

const ErrorCodePattern = /^[A-Z0-9_]{1,60}$/;
const SubjectTypePattern = /^[A-Z_]{1,40}$/;

// What a person is told. Raw error messages are never stored, because they can quote private content.
function DescribeError(status, errorCode) {
  if (!errorCode) return null;
  if (status === Status.MANUAL_REVIEW) return 'A person needs to complete this.';
  if (status === Status.FAILED) return 'This could not be completed (' + errorCode + ').';
  if (errorCode === 'INTERRUPTED') return 'Interrupted by a restart. It will start again.';
  return 'A temporary problem occurred (' + errorCode + '). It will be tried again.';
}

function CreateProgressService({ progressStore, now = Date.now, logger, heartbeatIntervalMs = HeartbeatIntervalMs, queueStateResolver = null }) {
  const Active = new Set();
  let Timer = null;
  const Code = (value) => (ErrorCodePattern.test(String(value || '')) ? String(value) : 'UNKNOWN');

  function Apply(id, allowed, event, build) {
    try {
      const operation = progressStore.Find(id);
      if (!operation || !allowed.includes(operation.status)) return false;
      const nowMs = now();
      const changes = build(operation, nowMs);
      if (!changes) return false;
      const next = Object.assign({}, operation, changes);
      const stage = (StagePlans[next.operationType] || [])[next.stageIndex];
      progressStore.Change(id, Object.assign({ updatedAtMs: nowMs }, changes), event && {
        atMs: nowMs, event, status: next.status, stageKey: stage ? stage.key : null, attempt: next.attempts, errorCode: next.errorCode,
      });
      if (next.status === Status.RUNNING) Active.add(id); else Active.delete(id);
      return true;
    } catch (error) {
      if (logger) logger.LogWarn('Progress could not be recorded: ' + error.name);
      return false;
    }
  }

  // I return the unfinished operation for this subject if there is one, so a retry keeps its identity.
  function Create({ operationType, subjectType, subjectId, ownerId = null }) {
    if (!StagePlans[operationType]) throw new Error('Unknown operation type.');
    if (!SubjectTypePattern.test(subjectType) || !Number.isInteger(subjectId)) throw new Error('Invalid operation subject.');
    const existing = progressStore.FindActive(operationType, subjectType, subjectId);
    if (existing) return existing.id;
    const id = randomUUID();
    progressStore.Insert({ id, operationType, subjectType, subjectId, ownerId, nowMs: now() });
    return id;
  }

  // A worker starts at the real stage it is about to execute. A hand-off between two queues can continue the
  // existing attempt; a scheduled retry starts a fresh attempt and keeps the previous event history.
  function Start(id, { stageKey = null, continuesPreviousAttempt = false } = {}) {
    return Apply(id, [Status.QUEUED, Status.WAITING_RETRY], 'STARTED', (operation, nowMs) => {
      const plan = StagePlans[operation.operationType] || [];
      const stageIndex = stageKey ? plan.findIndex((stage) => stage.key === stageKey) : 0;
      if (stageIndex < 0) return null;
      const isContinuation = continuesPreviousAttempt && operation.status === Status.QUEUED && operation.attempts > 0;
      return {
        status: Status.RUNNING, stageIndex, completedUnits: null, totalUnits: null, attempts: isContinuation ? operation.attempts : operation.attempts + 1,
        nextRetryAtMs: null, errorCode: null, startedAtMs: operation.startedAtMs || nowMs, heartbeatAtMs: nowMs,
      };
    });
  }

  // One part of an operation can finish in one durable queue and continue in another (CV extraction then assessment).
  // It is queued, not marked complete, and its identity and stage history remain intact.
  function HandOff(id) {
    return Apply(id, [Status.RUNNING], 'HANDED_OFF', (operation) => ({
      status: Status.QUEUED, nextRetryAtMs: null, completedUnits: null, totalUnits: null,
    }));
  }

  // Stages only move forward.
  function EnterStage(id, stageKey) {
    return Apply(id, [Status.RUNNING], 'STAGE', (operation, nowMs) => {
      const index = StagePlans[operation.operationType].findIndex((stage) => stage.key === stageKey);
      if (index <= operation.stageIndex) return null;
      return { stageIndex: index, completedUnits: null, totalUnits: null, heartbeatAtMs: nowMs };
    });
  }

  // Counted work inside the current stage, for example pages read out of pages found.
  function SetUnits(id, completed, total) {
    return Apply(id, [Status.RUNNING], null, (operation, nowMs) => {
      if (!Number.isInteger(completed) || !Number.isInteger(total) || total < 1 || completed < 0 || completed > total) return null;
      if (operation.totalUnits === total && completed <= operation.completedUnits) return null;
      return { completedUnits: completed, totalUnits: total, heartbeatAtMs: nowMs };
    });
  }

  const Finish = (status, event, allowed) => (id, errorCode) => Apply(id, allowed, event,
    (operation, nowMs) => ({ status, errorCode: status === Status.COMPLETED ? null : Code(errorCode), finishedAtMs: nowMs, nextRetryAtMs: null }));
  const Complete = Finish(Status.COMPLETED, 'COMPLETED', [Status.RUNNING]);
  const ReconcileComplete = Finish(Status.COMPLETED, 'RECONCILED_COMPLETED', [Status.QUEUED, Status.RUNNING, Status.WAITING_RETRY]);
  const SendToManualReview = Finish(Status.MANUAL_REVIEW, 'MANUAL_REVIEW', [Status.QUEUED, Status.RUNNING, Status.WAITING_RETRY]);
  const Fail = Finish(Status.FAILED, 'FAILED', [Status.QUEUED, Status.RUNNING, Status.WAITING_RETRY]);

  function ScheduleRetry(id, { errorCode, nextRetryAtMs }) {
    if (!Number.isFinite(nextRetryAtMs)) return false;
    return Apply(id, [Status.RUNNING], 'RETRY_SCHEDULED', () => ({ status: Status.WAITING_RETRY, errorCode: Code(errorCode), nextRetryAtMs: Math.round(nextRetryAtMs) }));
  }

  // The work stopped without finishing (shutdown or restart) and goes back to the queue.
  function Requeue(id) {
    // Keep the interrupted stage index for the audit event; the next worker sets its actual starting stage.
    return Apply(id, [Status.RUNNING], 'INTERRUPTED', () => ({ status: Status.QUEUED, errorCode: 'INTERRUPTED', completedUnits: null, totalUnits: null }));
  }

  // I run once at start-up, before the worker. Nothing can still be running in a process that has just started.
  // This assumes one server process, which SQLite on a single Railway volume already requires.
  function RecoverInterrupted() {
    return progressStore.ListRunning().filter((operation) => Requeue(operation.id)).length;
  }

  function ReconcileQueueState(resolveState) {
    if (typeof resolveState !== 'function' || typeof progressStore.ListUnfinished !== 'function') {
      return { checked: 0, queued: 0, waitingForRetry: 0, completed: 0, manualReview: 0, failed: 0, unavailable: 0 };
    }
    const result = { checked: 0, queued: 0, waitingForRetry: 0, completed: 0, manualReview: 0, failed: 0, unavailable: 0 };
    for (const operation of progressStore.ListUnfinished()) {
      result.checked += 1;
      let backing;
      try { backing = resolveState(operation); }
      catch (error) {
        result.unavailable += 1;
        if (logger) logger.LogWarn('Progress queue reconciliation was unavailable: ' + error.name);
        continue;
      }
      if (!backing || backing.status === 'MISSING') {
        if (Fail(operation.id, 'QUEUE_RECORD_MISSING')) result.failed += 1;
        continue;
      }
      if (backing.status === 'COMPLETED') { if (ReconcileComplete(operation.id)) result.completed += 1; continue; }
      if (backing.status === 'MANUAL_REVIEW') { if (SendToManualReview(operation.id, operation.errorCode || 'MANUAL_REVIEW')) result.manualReview += 1; continue; }
      if (backing.status === 'FAILED') { if (Fail(operation.id, operation.errorCode || 'QUEUE_FAILED')) result.failed += 1; continue; }
      if (backing.status === 'RUNNING') {
        if (operation.status !== Status.RUNNING) {
          Apply(operation.id, [Status.QUEUED, Status.WAITING_RETRY], 'QUEUE_RECONCILED_RUNNING', (current, nowMs) => ({
            status: Status.RUNNING, nextRetryAtMs: null, startedAtMs: current.startedAtMs || nowMs, heartbeatAtMs: nowMs,
          }));
        } else Active.add(operation.id);
        continue;
      }
      if (backing.status === 'QUEUED') {
        const retryAtMs = Number(backing.nextRetryAtMs);
        if (Number.isFinite(retryAtMs) && retryAtMs > now()) {
          if (operation.status === Status.WAITING_RETRY && operation.nextRetryAtMs === retryAtMs) { result.waitingForRetry += 1; continue; }
          const changed = Apply(operation.id, [Status.QUEUED, Status.RUNNING, Status.WAITING_RETRY], 'RETRY_RECONCILED', () => ({
            status: Status.WAITING_RETRY, nextRetryAtMs: retryAtMs, heartbeatAtMs: null,
          }));
          if (changed) result.waitingForRetry += 1;
        } else {
          const changed = Apply(operation.id, [Status.RUNNING, Status.WAITING_RETRY], 'QUEUE_RECONCILED', () => ({
            status: Status.QUEUED, nextRetryAtMs: null, heartbeatAtMs: null,
          }));
          if (changed) result.queued += 1;
        }
      }
    }
    return result;
  }

  function Beat() {
    try {
      // Reconcile persisted display state against the durable workflow rows at the same cadence as the heartbeat.
      // This repairs a missed terminal write without making the browser or client authoritative.
      if (typeof queueStateResolver === 'function') ReconcileQueueState(queueStateResolver);
      progressStore.Beat([...Active], now());
    } catch (error) {
      if (logger) logger.LogWarn('Progress heartbeat or queue reconciliation failed: ' + error.name);
    }
  }

  function StartHeartbeat() {
    if (Timer) return;
    Timer = setInterval(Beat, heartbeatIntervalMs);
    if (Timer.unref) Timer.unref();
  }

  function Stop() { if (Timer) clearInterval(Timer); Timer = null; }

  function Present(operation) {
    const plan = StagePlans[operation.operationType] || [];
    const stage = plan[operation.stageIndex] || null;
    const nowMs = now();
    const isRunning = operation.status === Status.RUNNING;
    const counted = operation.totalUnits ? operation.completedUnits / operation.totalUnits : 0;
    // The percentage counts finished stages only. It is null when the current step cannot be measured.
    let percent = null;
    if (operation.status === Status.COMPLETED) percent = 100;
    else if (isRunning && plan.length && (!stage.indeterminate || operation.totalUnits)) percent = Math.floor(((operation.stageIndex + counted) / plan.length) * 100);
    return {
      id: operation.id, operationType: operation.operationType, subjectType: operation.subjectType, subjectId: operation.subjectId,
      status: operation.status,
      stage: stage && !['QUEUED', 'COMPLETED'].includes(operation.status) ? { key: stage.key, label: stage.label, number: operation.stageIndex + 1, total: plan.length } : null,
      percent, isIndeterminate: isRunning && percent === null,
      elapsedMs: Math.max(0, (operation.finishedAtMs || nowMs) - operation.createdAtMs),
      attempts: operation.attempts,
      nextRetryAt: operation.nextRetryAtMs ? new Date(operation.nextRetryAtMs).toISOString() : null,
      lastHeartbeatAt: operation.heartbeatAtMs ? new Date(operation.heartbeatAtMs).toISOString() : null,
      isStale: isRunning && nowMs - operation.heartbeatAtMs > StaleHeartbeatMs,
      isFinished: FinishedStatuses.includes(operation.status),
      errorCode: operation.errorCode, errorMessage: DescribeError(operation.status, operation.errorCode),
      createdAt: new Date(operation.createdAtMs).toISOString(),
    };
  }

  function ListForUser(user, limit = 50) {
    if (!user) return [];
    const owned = progressStore.ListOwn(user.id, limit);
    const shared = progressStore.ListByTypes ? progressStore.ListByTypes(ListViewableTypes(user), limit) : progressStore.ListCv(limit);
    const unique = new Map([...owned, ...shared].map((operation) => [operation.id, operation]));
    return [...unique.values()].filter((operation) => CanViewOperation(user, operation))
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs).slice(0, limit).map(Present);
  }

  // A missing operation and someone else's operation look the same to the caller.
  function GetForUser(user, id) {
    const operation = progressStore.Find(String(id));
    if (!operation || !CanViewOperation(user, operation)) return null;
    return Object.assign(Present(operation), {
      history: progressStore.ListEvents(operation.id).map((item) => Object.assign({}, item, { at: new Date(item.atMs).toISOString(), atMs: undefined })),
    });
  }

  return {
    Create, Start, HandOff, EnterStage, SetUnits, ScheduleRetry, Requeue,
    Complete,
    SendToManualReview,
    Fail,
    RecoverInterrupted, ReconcileQueueState, Beat, StartHeartbeat, Stop, ListForUser, GetForUser,
  };
}

module.exports = { CreateProgressService };
