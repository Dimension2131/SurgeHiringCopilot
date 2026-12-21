'use strict';

(function InitialiseProgressUI(globalObject) {
  const ActiveStatuses = new Set(['QUEUED', 'RUNNING', 'WAITING_RETRY']);
  const FinishedStatuses = new Set(['COMPLETED', 'MANUAL_REVIEW', 'FAILED']);
  const OperationLabels = Object.freeze({
    CV_ASSESSMENT: 'CV assessment',
    SKILLS: 'Skill creation',
    ADVERT: 'Job advert generation',
    RUBRIC: 'Rubric creation',
    OUTCOME_DRAFT: 'Outcome message draft',
    QUESTION_PACK: 'Interview question pack',
    INTERVIEW_SUMMARY: 'Interview summary',
  });
  const StatusLabels = Object.freeze({
    QUEUED: 'Queued',
    RUNNING: 'In progress',
    WAITING_RETRY: 'AI busy, retrying',
    COMPLETED: 'Completed',
    MANUAL_REVIEW: 'Manual review needed',
    FAILED: 'Failed',
  });
  const FinishedItemsToShow = 4;
  const ActivePollMilliseconds = 7000;
  const IdlePollMilliseconds = 20000;

  function FormatDuration(milliseconds) {
    const seconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainder = seconds % 60;
    if (hours) return hours + 'h ' + minutes + 'm';
    if (minutes) return minutes + 'm ' + remainder + 's';
    return remainder + 's';
  }

  // The sentence shown while the AI is busy: a countdown to the next attempt, in plain words.
  function DescribeRetry(nextRetryAt, nowMs) {
    const retryMs = nextRetryAt ? new Date(nextRetryAt).getTime() : NaN;
    if (!Number.isFinite(retryMs)) return 'The AI is busy. It will try again shortly.';
    const waitMs = retryMs - nowMs;
    if (waitMs <= 0) return 'The AI is retrying now.';
    const seconds = Math.ceil(waitMs / 1000);
    const minutes = Math.floor(seconds / 60);
    const text = minutes ? minutes + 'm' + (seconds % 60 ? ' ' + (seconds % 60) + 's' : '') : seconds + 's';
    return 'The AI is busy. Retrying in ' + text + '.';
  }

  function FormatLocalDateTime(value) {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return date.toLocaleString();
  }

  function OperationSubject(operation) {
    if (!operation || !Number.isInteger(Number(operation.subjectId)) || Number(operation.subjectId) < 1) return '';
    const labels = {
      APPLICATION: 'Application',
      HIRING_REQUEST: 'Requisition',
      OUTCOME_JOB: 'Outcome message',
    };
    const label = labels[operation.subjectType];
    return label ? label + ' #' + operation.subjectId : '';
  }

  function SelectVisibleOperations(operations, types, finishedLimit = FinishedItemsToShow) {
    const allowed = new Set(Array.isArray(types) ? types : []);
    const matching = (Array.isArray(operations) ? operations : []).filter((operation) => operation && allowed.has(operation.operationType));
    const active = matching.filter((operation) => ActiveStatuses.has(operation.status));
    const finished = matching.filter((operation) => FinishedStatuses.has(operation.status));
    return active.concat(finished.slice(0, Math.max(0, finishedLimit)));
  }

  function CreateElement(documentObject, tagName, className, text) {
    const element = documentObject.createElement(tagName);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function RenderProgressBar(documentObject, operation, label) {
    const percentage = Number.isFinite(operation.percent) ? Math.max(0, Math.min(100, operation.percent)) : null;
    const isIndeterminate = operation.status === 'RUNNING' && operation.isIndeterminate === true && percentage === null;
    if (percentage === null && !isIndeterminate) return null;

    const meter = CreateElement(documentObject, 'div', 'ai-progress-meter');
    const track = CreateElement(documentObject, 'div', 'ai-progress-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', label);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    const bar = CreateElement(documentObject, 'div', 'ai-progress-bar');
    let visibleValue;
    if (percentage !== null) {
      track.setAttribute('aria-valuenow', String(percentage));
      track.setAttribute('aria-valuetext', percentage + '% complete');
      bar.style.width = percentage + '%';
      visibleValue = percentage + '% complete';
    } else {
      track.setAttribute('aria-valuetext', 'In progress; completion percentage unavailable');
      bar.classList.add('is-indeterminate');
      visibleValue = 'Not measurable';
    }
    track.appendChild(bar);
    meter.append(track, CreateElement(documentObject, 'span', 'ai-progress-percent', visibleValue));
    return meter;
  }

  function RenderOperation(documentObject, operation, receivedAtMs) {
    const item = CreateElement(documentObject, 'article', 'ai-progress-item');
    const heading = CreateElement(documentObject, 'div', 'ai-progress-item-heading');
    const title = CreateElement(documentObject, 'div', 'ai-progress-item-title');
    const label = OperationLabels[operation.operationType] || 'AI operation';
    const subject = OperationSubject(operation);
    title.appendChild(CreateElement(documentObject, 'h3', '', label));
    if (subject) title.appendChild(CreateElement(documentObject, 'p', 'ai-progress-subject', subject));
    const status = CreateElement(documentObject, 'span', 'ai-progress-status ai-progress-status-' + String(operation.status || 'unknown').toLowerCase(), StatusLabels[operation.status] || 'Status unavailable');
    heading.append(title, status);
    item.appendChild(heading);

    const stageText = operation.status === 'QUEUED'
      ? 'Waiting for a worker'
      : operation.stage && operation.stage.label
        ? operation.stage.label
        : operation.status === 'RUNNING' ? 'Processing' : '';
    if (stageText) item.appendChild(CreateElement(documentObject, 'p', 'ai-progress-stage', stageText));

    const progressBar = RenderProgressBar(documentObject, operation, label + ' progress');
    if (progressBar) item.appendChild(progressBar);

    const elapsedMs = Math.max(0, Number(operation.elapsedMs) || 0) + (ActiveStatuses.has(operation.status) ? Math.max(0, Date.now() - receivedAtMs) : 0);
    const details = CreateElement(documentObject, 'div', 'ai-progress-details');
    const elapsedText = CreateElement(documentObject, 'span', '', 'Elapsed ' + FormatDuration(elapsedMs));
    // The page only hears from the server every few seconds, so active timers are kept moving by a one-second tick.
    if (ActiveStatuses.has(operation.status)) elapsedText.setAttribute('data-elapsed-start', String(Date.now() - elapsedMs));
    details.appendChild(elapsedText);
    if (Number.isInteger(operation.attempts) && operation.attempts > 0) {
      details.appendChild(CreateElement(documentObject, 'span', '', 'Attempt ' + operation.attempts));
    }
    if (operation.lastHeartbeatAt) {
      const heartbeat = FormatLocalDateTime(operation.lastHeartbeatAt);
      if (heartbeat) details.appendChild(CreateElement(documentObject, 'span', '', 'Last heartbeat ' + heartbeat));
    } else if (operation.status === 'QUEUED') {
      details.appendChild(CreateElement(documentObject, 'span', '', 'Worker has not started yet'));
    }
    item.appendChild(details);

    if (operation.status === 'WAITING_RETRY') {
      const retryNote = CreateElement(documentObject, 'p', 'ai-progress-note', DescribeRetry(operation.nextRetryAt, Date.now()));
      if (operation.nextRetryAt) retryNote.setAttribute('data-retry-at', String(operation.nextRetryAt));
      item.appendChild(retryNote);
    }
    if (operation.isStale === true) {
      item.appendChild(CreateElement(documentObject, 'p', 'ai-progress-note ai-progress-note-warning', 'The worker heartbeat is overdue. The displayed state is being checked against the server.'));
    }
    if (operation.status === 'COMPLETED') {
      item.appendChild(CreateElement(documentObject, 'p', 'ai-progress-note ai-progress-note-success', 'This operation completed successfully.'));
    } else if (operation.status === 'MANUAL_REVIEW') {
      item.appendChild(CreateElement(documentObject, 'p', 'ai-progress-note ai-progress-note-warning', operation.errorMessage || 'A person needs to complete this.'));
    } else if (operation.status === 'FAILED') {
      item.appendChild(CreateElement(documentObject, 'p', 'ai-progress-note ai-progress-note-error', operation.errorMessage || 'This operation could not be completed.'));
    } else if (operation.errorMessage) {
      item.appendChild(CreateElement(documentObject, 'p', 'ai-progress-note', operation.errorMessage));
    }
    return item;
  }

  function Mount(root, options = {}) {
    if (!root || !globalObject || !globalObject.document || !globalObject.Surge || typeof globalObject.Surge.GetJson !== 'function') return null;
    const documentObject = globalObject.document;
    const requestedTypes = Array.isArray(options.types) ? options.types : String(root.dataset.progressTypes || '').split(',').map((item) => item.trim()).filter(Boolean);
    const allowedTypes = requestedTypes.filter((type) => Object.prototype.hasOwnProperty.call(OperationLabels, type));
    if (!allowedTypes.length) return null;

    let operations = [];
    let receivedAtMs = Date.now();
    let lastError = '';
    let firstLoad = true;
    let isFetching = false;
    let stopped = false;
    let timer = null;

    function Announce(selected) {
      if (typeof root.dispatchEvent !== 'function' || typeof globalObject.CustomEvent !== 'function') return;
      const count = (statuses) => selected.filter((operation) => statuses.includes(operation.status)).length;
      root.dispatchEvent(new globalObject.CustomEvent('surge:progress-rendered', {
        bubbles: true,
        detail: {
          active: count(['QUEUED', 'RUNNING']), waitingRetry: count(['WAITING_RETRY']), failed: count(['FAILED']),
          activeIds: selected.filter((operation) => ActiveStatuses.has(operation.status)).map((operation) => operation.id),
        },
      }));
    }

    function Render() {
      const selected = SelectVisibleOperations(operations, allowedTypes);
      if (!selected.length && !firstLoad && !lastError) {
        root.hidden = true;
        root.replaceChildren();
        Announce(selected);
        return;
      }
      root.hidden = false;
      root.replaceChildren();
      const panel = CreateElement(documentObject, 'div', 'ai-progress-panel');
      const heading = CreateElement(documentObject, 'div', 'ai-progress-panel-heading');
      heading.appendChild(CreateElement(documentObject, 'h2', '', 'AI activity'));
      heading.appendChild(CreateElement(documentObject, 'p', 'ai-progress-caption', 'Live status is read from the saved operation record.'));
      panel.appendChild(heading);
      if (firstLoad) {
        panel.appendChild(CreateElement(documentObject, 'p', 'hint', 'Loading AI activity…'));
      } else if (lastError) {
        panel.appendChild(CreateElement(documentObject, 'p', 'ai-progress-note ai-progress-note-warning', 'AI activity could not be refreshed. The last saved status is shown where available.'));
      }
      if (selected.length) {
        const list = CreateElement(documentObject, 'div', 'ai-progress-list');
        selected.forEach((operation) => list.appendChild(RenderOperation(documentObject, operation, receivedAtMs)));
        panel.appendChild(list);
      } else if (!firstLoad && !lastError) {
        panel.appendChild(CreateElement(documentObject, 'p', 'hint', 'No tracked AI activity for this area.'));
      }
      root.appendChild(panel);
      Announce(selected);
    }

    function ScheduleNext() {
      if (stopped) return;
      if (timer) globalObject.clearTimeout(timer);
      const hasActive = operations.some((operation) => allowedTypes.includes(operation.operationType) && ActiveStatuses.has(operation.status));
      const delay = hasActive ? ActivePollMilliseconds : IdlePollMilliseconds;
      timer = globalObject.setTimeout(() => { timer = null; Refresh(); }, delay);
    }

    async function Refresh() {
      if (stopped || isFetching || documentObject.hidden) return;
      isFetching = true;
      try {
        const result = await globalObject.Surge.GetJson('/api/progress');
        if (stopped) return;
        if (result.status === 200 && result.data && Array.isArray(result.data.operations)) {
          operations = result.data.operations;
          receivedAtMs = Date.now();
          lastError = '';
        } else {
          lastError = (result.data && result.data.error) || 'Progress request failed.';
        }
      } catch (error) {
        lastError = 'Progress request failed.';
      } finally {
        isFetching = false;
        firstLoad = false;
        Render();
        ScheduleNext();
      }
    }

    let tickTimer = null;
    function Tick() {
      const nowMs = Date.now();
      root.querySelectorAll('[data-retry-at]').forEach((note) => { note.textContent = DescribeRetry(note.getAttribute('data-retry-at'), nowMs); });
      root.querySelectorAll('[data-elapsed-start]').forEach((span) => { span.textContent = 'Elapsed ' + FormatDuration(nowMs - Number(span.getAttribute('data-elapsed-start'))); });
    }
    function StartTicking() {
      if (!tickTimer && typeof globalObject.setInterval === 'function') tickTimer = globalObject.setInterval(Tick, 1000);
    }
    function StopTicking() {
      if (tickTimer && typeof globalObject.clearInterval === 'function') globalObject.clearInterval(tickTimer);
      tickTimer = null;
    }
    function OnPageShow() {
      stopped = false;
      StartTicking();
      Refresh();
    }
    function OnPageHide() {
      stopped = true;
      StopTicking();
      if (timer) globalObject.clearTimeout(timer);
      timer = null;
    }
    function OnVisibilityChange() {
      if (!documentObject.hidden) Refresh();
      else if (timer) { globalObject.clearTimeout(timer); timer = null; }
    }

    globalObject.addEventListener('pageshow', OnPageShow);
    globalObject.addEventListener('pagehide', OnPageHide);
    documentObject.addEventListener('visibilitychange', OnVisibilityChange);
    globalObject.addEventListener('surge:progress-refresh', Refresh);
    Render();
    StartTicking();
    Refresh();

    return {
      Refresh,
      Dispose() {
        OnPageHide();
        globalObject.removeEventListener('pageshow', OnPageShow);
        globalObject.removeEventListener('pagehide', OnPageHide);
        documentObject.removeEventListener('visibilitychange', OnVisibilityChange);
        globalObject.removeEventListener('surge:progress-refresh', Refresh);
      },
    };
  }

  function AutoMount() {
    if (!globalObject || !globalObject.document) return [];
    return Array.from(globalObject.document.querySelectorAll('[data-ai-progress]')).map((root) => Mount(root)).filter(Boolean);
  }

  function RefreshAll() {
    if (!globalObject) return;
    globalObject.dispatchEvent(new globalObject.Event('surge:progress-refresh'));
  }

  const api = Object.freeze({
    Mount,
    AutoMount,
    RefreshAll,
    FormatDuration,
    DescribeRetry,
    FormatLocalDateTime,
    OperationSubject,
    SelectVisibleOperations,
    OperationLabels,
    StatusLabels,
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (globalObject) {
    globalObject.SurgeProgressUI = api;
    if (globalObject.document) AutoMount();
  }
})(typeof window !== 'undefined' ? window : null);
