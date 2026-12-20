'use strict';

window.Surge = (function CreateSurgeHelpers() {
  const Brand = (function ReadBrand() {
    const fallback = { name: 'Surge', lowerName: 'surge', product: 'Hiring Copilot', careers: 'Careers', requestMarker: 'SurgeApp' };
    const tag = typeof document !== 'undefined' && document.querySelector ? document.querySelector('meta[name="app-brand"]') : null;
    if (!tag) return Object.freeze(fallback);
    return Object.freeze({ name: tag.content || fallback.name, lowerName: tag.dataset.lower || fallback.lowerName, product: tag.dataset.product || fallback.product,
      careers: tag.dataset.careers || fallback.careers, requestMarker: tag.dataset.marker || fallback.requestMarker });
  })();

  const EndpointsWhereUnauthorisedIsNormal = ['/api/auth/login', '/api/auth/register'];
  let CurrentUserRequest = null;

  let IsLeavingForSignIn = false;
  function GoToSignIn() {
    if (IsLeavingForSignIn) return;
    IsLeavingForSignIn = true;
    window.location.replace('/?expired=1');
  }

  function ReturnToSignInIfSignedOut(url, response) {
    if (response.status === 401 && !EndpointsWhereUnauthorisedIsNormal.some((endpoint) => url.startsWith(endpoint))) {
      GoToSignIn();
    }
  }

  function WasRevisited(event) {
    const navigation = window.performance.getEntriesByType('navigation')[0];
    return Boolean(event.persisted || (navigation && navigation.type === 'back_forward'));
  }

  async function SendJson(method, url, payload, options) {
    const response = await fetch(url, {
      method,
      keepalive: Boolean(options && options.keepalive),
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': Brand.requestMarker },
      body: JSON.stringify(payload || {}),
    });
    ReturnToSignInIfSignedOut(url, response);
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    return { status: response.status, data };
  }

  function PostJson(url, payload) {
    return SendJson('POST', url, payload);
  }

  async function GetJson(url) {
    const response = await fetch(url, { credentials: 'same-origin' });
    ReturnToSignInIfSignedOut(url, response);
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    return { status: response.status, data };
  }

  function GetCurrentUser() {
    if (!CurrentUserRequest) {
      CurrentUserRequest = fetch('/api/auth/me', { credentials: 'same-origin' }).then(async (response) => {
        let data = null;
        try { data = await response.json(); } catch (error) { data = null; }
        return { status: response.status, data };
      }).catch((error) => {
        CurrentUserRequest = null;
        throw error;
      });
    }
    return CurrentUserRequest;
  }

  function ShowText(element, message) {
    element.textContent = message;
    element.hidden = false;
  }

  function ShowRetryableError(element, message, retry) {
    if (!element) return;
    const wasHidden = element.dataset.retryWasHidden !== undefined ? element.dataset.retryWasHidden === 'true' : element.hidden;
    element.dataset.retryWasHidden = String(wasHidden);
    element.textContent = message;
    element.hidden = false;
    if (!element.classList.contains('error')) element.classList.add('load-failed');
    if (typeof retry !== 'function') return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ghost small retry-button';
    button.textContent = 'Retry';
    button.addEventListener('click', async () => {
      button.disabled = true;
      button.textContent = 'Retrying…';
      element.classList.remove('load-failed');
      try {
        await retry();
      } catch (error) {
        // The page's own failure path shows its message; nothing more to do here.
      }
      if (button.isConnected && element.contains(button)) {
        button.disabled = false;
        button.textContent = 'Retry';
        element.hidden = wasHidden;
        element.textContent = '';
        delete element.dataset.retryWasHidden;
      }
    });
    element.append(' ', button);
  }

  function IsRetryableStatus(status) {
    const code = Number(status) || 0;
    return code === 0 || code === 408 || code === 429 || code >= 500;
  }

  function HideText(element) {
    element.textContent = '';
    element.hidden = true;
  }

  function SetUpPasswordToggle(toggleButton, inputs) {
    toggleButton.addEventListener('click', () => {
      const show = toggleButton.getAttribute('aria-pressed') !== 'true';
      inputs.forEach((input) => { input.type = show ? 'text' : 'password'; });
      toggleButton.setAttribute('aria-pressed', String(show));
      toggleButton.textContent = show ? 'Hide' : 'Show';
    });
    window.addEventListener('pageshow', (event) => {
      if (WasRevisited(event)) {
        inputs.forEach((input) => { input.type = 'password'; });
        toggleButton.setAttribute('aria-pressed', 'false');
        toggleButton.textContent = 'Show';
      }
    });
  }

  function SetUpBackButtonProtection(options) {
    window.addEventListener('pageshow', (event) => {
      if (!WasRevisited(event)) {
        return;
      }
      document.querySelectorAll('form').forEach((form) => form.reset());
      if (options && options.signedInPage) {
        GetJson('/api/auth/me').catch(() => {});
      }
    });
  }

  let SuccessNoticeCount = 0;
  const SavedTickMilliseconds = 1600;

  function FlashSaved(button) {
    if (!button.isConnected || button.hidden) return;
    window.clearTimeout(Number(button.dataset.savedTimer));
    button.classList.add('is-saved');
    button.dataset.savedTimer = String(window.setTimeout(() => button.classList.remove('is-saved'), SavedTickMilliseconds));
  }


  async function ResendVerification(button, messageElement) {
    if (button) button.disabled = true;
    try {
      const sent = await PostJson('/api/auth/resend-verification', {});
      const text = (sent.data && (sent.data.message || sent.data.error)) || 'Please try again later.';
      ShowText(messageElement, text);
    } catch (error) {
      ShowText(messageElement, 'Could not reach the server. Please try again.');
    } finally {
      if (button) button.disabled = false;
    }
  }
  async function RunWithButtonDisabled(button, work) {
    const successesBefore = SuccessNoticeCount;
    if (button) {
      button.disabled = true;
    }
    try {
      await work();
    } finally {
      if (button) {
        button.disabled = false;
        if (SuccessNoticeCount > successesBefore) FlashSaved(button);
      }
    }
  }

  function SetUpEnterToAdvance(form) {
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
        return;
      }
      if (!(event.target instanceof HTMLInputElement)) {
        return;
      }
      const boxes = Array.from(form.querySelectorAll('input, select, textarea'))
        .filter((box) => !box.disabled && box.type !== 'hidden' && box.offsetParent !== null);
      const nextBox = boxes[boxes.indexOf(event.target) + 1];
      if (nextBox) {
        event.preventDefault();
        nextBox.focus();
      }
    });
  }


  const NoticeVisibleMilliseconds = 6000;
  const MaximumVisibleNotices = 4;
  const UndoWindowMilliseconds = 7000;

  function RemoveNotice(notice) {
    if (notice.commitNow) notice.commitNow();
    else notice.remove();
  }
  const NoticeRegionId = 'notice-region';

  function FindOrCreateNoticeRegion() {
    let region = document.getElementById(NoticeRegionId);
    if (!region) {
      region = document.createElement('div');
      region.id = NoticeRegionId;
      region.className = 'notice-region';
      region.setAttribute('role', 'status');
      region.setAttribute('aria-live', 'polite');
      document.body.appendChild(region);
    }
    return region;
  }

  function ShowSuccessNotice(message) {
    SuccessNoticeCount += 1;
    const region = FindOrCreateNoticeRegion();
    Array.from(region.children).filter((older) => older.dataset.message === message).forEach((older) => older.remove());
    while (region.children.length >= MaximumVisibleNotices) RemoveNotice(region.firstElementChild);

    const notice = document.createElement('div');
    notice.className = 'surge-notice';
    notice.dataset.message = message;
    const text = document.createElement('p');
    text.className = 'surge-notice-text';
    text.textContent = message;
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'surge-notice-close';
    closeButton.setAttribute('aria-label', 'Close notification');
    closeButton.textContent = '\u00d7';
    notice.append(text, closeButton);
    region.appendChild(notice);

    let millisecondsLeft = NoticeVisibleMilliseconds;
    let startedAt = 0;
    let timerId = null;
    const StartTimer = () => {
      if (timerId !== null) return;
      startedAt = Date.now();
      timerId = window.setTimeout(() => notice.remove(), millisecondsLeft);
    };
    const PauseTimer = () => {
      if (timerId === null) return;
      window.clearTimeout(timerId);
      timerId = null;
      millisecondsLeft = Math.max(millisecondsLeft - (Date.now() - startedAt), 1000);
    };
    notice.addEventListener('mouseenter', PauseTimer);
    notice.addEventListener('mouseleave', StartTimer);
    notice.addEventListener('focusin', PauseTimer);
    notice.addEventListener('focusout', (event) => { if (!notice.contains(event.relatedTarget)) StartTimer(); });

    const previouslyFocused = document.activeElement;
    closeButton.addEventListener('click', () => {
      const hadFocus = notice.contains(document.activeElement);
      PauseTimer();
      notice.remove();
      if (hadFocus && previouslyFocused && previouslyFocused !== document.body && previouslyFocused.isConnected) previouslyFocused.focus();
    });
    StartTimer();
  }

  const RowMotionMilliseconds = 200;
  const RowMotionEase = 'cubic-bezier(0.23, 1, 0.32, 1)';
  const RowMotions = new WeakMap();

  function CanAnimateRow(row) {
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return !reduced && typeof row.animate === 'function';
  }

  function StopRowMotion(row) {
    const running = RowMotions.get(row);
    if (running) { RowMotions.delete(row); running.cancel(); }
  }

  function CollapseRow(row) {
    StopRowMotion(row);
    if (!CanAnimateRow(row) || row.hidden) { row.hidden = true; return; }
    const options = { duration: RowMotionMilliseconds, easing: RowMotionEase, fill: 'forwards' };
    let motion;
    if (row.tagName === 'TR') {
      motion = row.animate([{ opacity: 1 }, { opacity: 0 }], options);
    } else {
      const height = row.getBoundingClientRect().height;
      const closed = { height: '0px', opacity: 0, overflow: 'hidden', paddingTop: 0, paddingBottom: 0, marginTop: 0, marginBottom: 0, borderTopWidth: 0, borderBottomWidth: 0 };
      motion = row.animate([{ height: height + 'px', opacity: 1, overflow: 'hidden' }, closed], options);
    }
    RowMotions.set(row, motion);
    motion.onfinish = () => {
      if (RowMotions.get(row) !== motion) return;
      RowMotions.delete(row);
      row.hidden = true;
      motion.cancel();
    };
  }

  function RestoreRow(row) {
    StopRowMotion(row);
    const wasHidden = row.hidden;
    row.hidden = false;
    if (!wasHidden || !CanAnimateRow(row)) return;
    const options = { duration: RowMotionMilliseconds, easing: RowMotionEase };
    let motion;
    if (row.tagName === 'TR') {
      motion = row.animate([{ opacity: 0 }, { opacity: 1 }], options);
    } else {
      const height = row.getBoundingClientRect().height;
      const closed = { height: '0px', opacity: 0, overflow: 'hidden', paddingTop: 0, paddingBottom: 0, marginTop: 0, marginBottom: 0, borderTopWidth: 0, borderBottomWidth: 0 };
      motion = row.animate([closed, { height: height + 'px', opacity: 1, overflow: 'hidden' }], options);
    }
    RowMotions.set(row, motion);
    motion.onfinish = () => { if (RowMotions.get(row) === motion) RowMotions.delete(row); };
  }

  function ShowUndoNotice(message, handlers) {
    const region = FindOrCreateNoticeRegion();
    while (region.children.length >= MaximumVisibleNotices) RemoveNotice(region.firstElementChild);
    const notice = document.createElement('div');
    notice.className = 'surge-notice surge-notice-undo';
    const text = document.createElement('p');
    text.className = 'surge-notice-text';
    text.textContent = message;
    const undoButton = document.createElement('button');
    undoButton.type = 'button';
    undoButton.className = 'surge-notice-action';
    undoButton.textContent = 'Undo';
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'surge-notice-close';
    closeButton.setAttribute('aria-label', 'Dismiss and keep it deleted');
    closeButton.textContent = '\u00d7';
    const bar = document.createElement('span');
    bar.className = 'surge-notice-timer';
    bar.setAttribute('aria-hidden', 'true');
    bar.style.animationDuration = UndoWindowMilliseconds + 'ms';
    notice.append(text, undoButton, closeButton, bar);
    region.appendChild(notice);

    let settled = false;
    let timerId = null;
    let startedAt = 0;
    let millisecondsLeft = UndoWindowMilliseconds;
    const Settle = (outcome, options) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timerId);
      window.removeEventListener('pagehide', OnPageHide);
      notice.remove();
      if (outcome === 'undo' && handlers.onUndo) handlers.onUndo();
      if (outcome === 'commit' && handlers.onCommit) handlers.onCommit(options || { keepalive: false });
    };
    const OnPageHide = () => Settle('commit', { keepalive: true });
    const StartTimer = () => {
      if (settled || timerId !== null) return;
      startedAt = Date.now();
      bar.style.animationPlayState = 'running';
      timerId = window.setTimeout(() => Settle('commit'), millisecondsLeft);
    };
    const PauseTimer = () => {
      if (timerId === null) return;
      window.clearTimeout(timerId);
      timerId = null;
      millisecondsLeft = Math.max(millisecondsLeft - (Date.now() - startedAt), 1500);
      bar.style.animationPlayState = 'paused';
    };
    notice.addEventListener('mouseenter', PauseTimer);
    notice.addEventListener('mouseleave', StartTimer);
    notice.addEventListener('focusin', PauseTimer);
    notice.addEventListener('focusout', (event) => { if (!notice.contains(event.relatedTarget)) StartTimer(); });
    notice.commitNow = () => Settle('commit');
    undoButton.addEventListener('click', () => Settle('undo'));
    closeButton.addEventListener('click', () => Settle('commit'));
    window.addEventListener('pagehide', OnPageHide);
    StartTimer();
  }

  const PageState = (function CreatePageState() {
    const baseTitle = typeof document !== 'undefined' ? document.title : '';

    function Read() {
      return new URLSearchParams(window.location.search);
    }

    function Build(values) {
      const params = Read();
      Object.keys(values).forEach((key) => {
        const value = values[key];
        if (value === null || value === undefined || value === '') params.delete(key);
        else params.set(key, String(value));
      });
      const query = params.toString();
      return window.location.pathname + (query ? '?' + query : '') + window.location.hash;
    }

    function Replace(values) {
      const address = Build(values);
      if (address === window.location.pathname + window.location.search + window.location.hash) return;
      try { window.history.replaceState(window.history.state, '', address); } catch (error) { /* the page still works without it */ }
    }

    function Push(values) {
      const address = Build(values);
      if (address === window.location.pathname + window.location.search + window.location.hash) return;
      try { window.history.pushState({ surgePageState: true }, '', address); } catch (error) { /* the page still works without it */ }
    }

    function OnPopState(handler) {
      window.addEventListener('popstate', () => handler(Read()));
    }

    function SetTitle(prefix) {
      const text = String(prefix || '').trim();
      document.title = text ? text + ' - ' + baseTitle : baseTitle;
    }

    return { Read, Replace, Push, OnPopState, SetTitle };
  })();

  function SetCrumbDetail(text) {
    const section = document.getElementById('crumb-section');
    const item = document.getElementById('crumb-detail');
    const title = document.getElementById('crumb-detail-title');
    if (!section || !item || !title) return;
    const name = String(text || '').trim();
    title.textContent = name;
    item.hidden = !name;
    if (name) section.removeAttribute('aria-current');
    else section.setAttribute('aria-current', 'page');
  }

  if (document.body) FindOrCreateNoticeRegion();
  else document.addEventListener('DOMContentLoaded', FindOrCreateNoticeRegion, { once: true });

  return {
    SendJson, PostJson, GetJson, GetCurrentUser, GoToSignIn, ShowText, ShowRetryableError, IsRetryableStatus, HideText, SetUpPasswordToggle, SetUpEnterToAdvance,
    SetUpBackButtonProtection, RunWithButtonDisabled, ResendVerification, ShowSuccessNotice, ShowUndoNotice, CollapseRow, RestoreRow, Brand, PageState, SetCrumbDetail,
  };
})();

(function LinkWordmarksHome() {
  function Link() {
    if (window.location.pathname === '/') return;
    document.querySelectorAll('.wordmark').forEach((mark) => {
      if (mark.querySelector('a') || mark.closest('.sidebar')) return;
      const link = document.createElement('a');
      link.className = 'wordmark-link';
      link.href = '/';
      link.setAttribute('aria-label', 'Home');
      while (mark.firstChild) link.appendChild(mark.firstChild);
      mark.appendChild(link);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', Link); else Link();
})();

(function WatchLoadingSkeletons() {
  const WaitingText = 'Loading…';
  function Watch(skeleton) {
    const target = document.getElementById(skeleton.getAttribute('data-skeleton-until'));
    const Finish = () => { skeleton.hidden = true; };
    if (!target) { Finish(); return; }
    let timer = null;
    const observer = new MutationObserver(() => {
      if (target.textContent.trim() === WaitingText) return;
      observer.disconnect();
      clearTimeout(timer);
      Finish();
    });
    observer.observe(target, { childList: true, characterData: true, subtree: true });
    timer = setTimeout(() => { observer.disconnect(); Finish(); }, 15000);
  }
  function Start() { document.querySelectorAll('[data-skeleton-until]').forEach(Watch); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', Start); else Start();
})();
