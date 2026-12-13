'use strict';

// I give every drop-down list one shared look on devices with a mouse. The real <select> stays in the page (same id,
// value and change events, so no page script has to change); I hide it and show a button and a list in its place.
// Phones and other touch devices keep the native picker, which is better there, so I do nothing on them.
(function SetUpSelectMenus() {
  if (!window.matchMedia || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  // These sizes are in pixels (and milliseconds for the typing pause); I keep them here so the list behaves the same everywhere.
  const ListGapPixels = 4;
  const ViewportMarginPixels = 8;
  const ListMinimumHeightPixels = 120;
  const ListMaximumHeightPixels = 288;
  const ListMaximumWidthPixels = 480;
  const RoomNeededBelowPixels = 180;
  const TypeAheadPauseMilliseconds = 600;

  const valueDescriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  const indexDescriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
  const menus = new WeakMap();
  let counter = 0;
  let openMenu = null;

  // I replace one real select with a button and a list, keeping the select itself in the page and in step with them.
  function UpgradeSelect(select) {
    if (menus.has(select) || select.multiple || select.size > 1) return;
    counter += 1;
    const number = counter;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.id = (select.id || 'select-' + number) + '-menu';
    trigger.className = 'select-menu-trigger';
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    const label = document.createElement('span');
    label.className = 'select-menu-label';
    const chevron = document.createElement('span');
    chevron.className = 'select-menu-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    trigger.append(label, chevron);

    // I name the button after the same label the real select has, and keep the real select out of the tab order.
    const labels = select.labels ? Array.from(select.labels) : [];
    const onLabelClick = (event) => { event.preventDefault(); trigger.focus(); };
    if (labels.length) {
      labels.forEach((item) => {
        if (!item.id) item.id = 'select-label-' + number;
        item.addEventListener('click', onLabelClick);
      });
      trigger.setAttribute('aria-labelledby', labels.map((item) => item.id).concat(trigger.id).join(' '));
    } else if (select.getAttribute('aria-label')) {
      trigger.setAttribute('aria-label', select.getAttribute('aria-label'));
    }
    select.classList.add('select-menu-native');
    select.setAttribute('aria-hidden', 'true');
    select.tabIndex = -1;
    select.after(trigger);

    let list = null;
    let items = [];
    let activeIndex = -1;
    let typed = '';
    let typedTimer = 0;

    // I copy what the real select says (chosen text, disabled, invalid, hidden) onto the button.
    function SyncButtonWithSelect() {
      const option = select.options[select.selectedIndex];
      const text = option ? option.textContent.trim() : '';
      label.textContent = text || '\u00a0';
      label.classList.toggle('is-placeholder', !option || option.value === '');
      trigger.disabled = select.disabled;
      trigger.hidden = select.hidden;
      trigger.classList.toggle('is-invalid', select.getAttribute('aria-invalid') === 'true');
      ['aria-describedby', 'aria-required'].forEach((name) => {
        const value = select.getAttribute(name) || (name === 'aria-required' && select.required ? 'true' : null);
        if (value) trigger.setAttribute(name, value); else trigger.removeAttribute(name);
      });
    }

    // Page scripts set select.value and select.selectedIndex directly, so I keep the button in step when they do.
    Object.defineProperty(select, 'value', { configurable: true, get() { return valueDescriptor.get.call(this); }, set(value) { valueDescriptor.set.call(this, value); SyncButtonWithSelect(); } });
    Object.defineProperty(select, 'selectedIndex', { configurable: true, get() { return indexDescriptor.get.call(this); }, set(value) { indexDescriptor.set.call(this, value); SyncButtonWithSelect(); } });
    select.focus = (options) => trigger.focus(options);

    const observer = new MutationObserver(SyncButtonWithSelect);
    observer.observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'aria-invalid', 'aria-describedby', 'required', 'selected', 'value', 'label'] });
    select.addEventListener('change', SyncButtonWithSelect);
    const form = select.form;
    const onReset = () => setTimeout(SyncButtonWithSelect, 0);
    if (form) form.addEventListener('reset', onReset);

    // I place the list under the button, or above it when there is more room there, and keep it on screen.
    function PositionList() {
      const rect = trigger.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - ViewportMarginPixels;
      const above = rect.top - ViewportMarginPixels;
      const openBelow = below >= RoomNeededBelowPixels || below >= above;
      list.style.minWidth = rect.width + 'px';
      list.style.maxWidth = Math.max(rect.width, Math.min(ListMaximumWidthPixels, window.innerWidth - 2 * ViewportMarginPixels)) + 'px';
      list.style.left = Math.max(ViewportMarginPixels, Math.min(rect.left, window.innerWidth - rect.width - ViewportMarginPixels)) + 'px';
      list.style.maxHeight = Math.max(ListMinimumHeightPixels, Math.min(ListMaximumHeightPixels, openBelow ? below : above)) + 'px';
      if (openBelow) { list.style.top = (rect.bottom + ListGapPixels) + 'px'; list.style.bottom = 'auto'; }
      else { list.style.bottom = (window.innerHeight - rect.top + ListGapPixels) + 'px'; list.style.top = 'auto'; }
    }

    // I highlight one option, tell screen readers which one it is, and scroll it into view when the keyboard moved it.
    function SetActiveOption(index, scroll) {
      if (items[activeIndex]) items[activeIndex].element.classList.remove('is-active');
      activeIndex = index;
      if (items[index]) {
        items[index].element.classList.add('is-active');
        trigger.setAttribute('aria-activedescendant', items[index].element.id);
        if (scroll) items[index].element.scrollIntoView({ block: 'nearest' });
      } else {
        trigger.removeAttribute('aria-activedescendant');
      }
    }

    // I move the highlight up or down, wrapping round and skipping options that are switched off.
    function MoveActiveOption(step) {
      let index = activeIndex;
      for (let tries = 0; tries < items.length; tries += 1) {
        index = (index + step + items.length) % items.length;
        if (!items[index].disabled) { SetActiveOption(index, true); return; }
      }
    }

    // I make an option the chosen one on the real select, close the list, and fire input and change as a click on a native list would.
    function ChooseOption(index) {
      const entry = items[index];
      if (!entry || entry.disabled) return;
      const changed = entry.option.index !== select.selectedIndex;
      select.selectedIndex = entry.option.index;
      CloseList(true);
      if (changed) {
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    // I build the list from the real select's options and groups and show it; only one list is open at a time.
    function OpenList() {
      if (list || trigger.disabled) return;
      if (openMenu) openMenu.close(false);
      list = document.createElement('div');
      list.id = trigger.id + '-list';
      list.className = 'select-menu-list';
      list.setAttribute('role', 'listbox');
      items = [];
      // I add one option row to the list, marking it chosen or switched off the way the real option is.
      function AddOptionToList(option, groupDisabled) {
        const element = document.createElement('div');
        element.className = 'select-menu-option';
        element.id = list.id + '-' + items.length;
        element.setAttribute('role', 'option');
        element.setAttribute('aria-selected', String(option.selected));
        const disabled = option.disabled || groupDisabled;
        if (disabled) element.setAttribute('aria-disabled', 'true');
        element.textContent = option.textContent.trim() || '\u00a0';
        const index = items.length;
        element.addEventListener('mousemove', () => { if (activeIndex !== index && !disabled) SetActiveOption(index, false); });
        element.addEventListener('click', () => ChooseOption(index));
        list.appendChild(element);
        items.push({ element, option, disabled });
      }
      Array.from(select.children).forEach((child) => {
        if (child.tagName === 'OPTGROUP') {
          const heading = document.createElement('div');
          heading.className = 'select-menu-group';
          heading.setAttribute('role', 'presentation');
          heading.textContent = child.label;
          list.appendChild(heading);
          Array.from(child.children).forEach((option) => AddOptionToList(option, child.disabled));
        } else if (child.tagName === 'OPTION') {
          AddOptionToList(child, false);
        }
      });
      // I keep the keyboard on the button, so clicking in the list must not steal the focus.
      list.addEventListener('mousedown', (event) => event.preventDefault());
      (select.closest('dialog') || document.body).appendChild(list);
      trigger.setAttribute('aria-expanded', 'true');
      trigger.setAttribute('aria-controls', list.id);
      PositionList();
      SetActiveOption(Math.max(0, items.findIndex((entry) => entry.option.index === select.selectedIndex)), true);
      openMenu = { close: CloseList, trigger, list };
      window.addEventListener('resize', CloseListOnResize);
      window.addEventListener('scroll', CloseListOnOutsideScroll, true);
      document.addEventListener('pointerdown', CloseListOnOutsidePress, true);
    }

    // I remove the list and its page-level listeners, and can send the keyboard back to the button.
    function CloseList(returnFocus) {
      if (!list) return;
      list.remove();
      list = null;
      items = [];
      activeIndex = -1;
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-controls');
      trigger.removeAttribute('aria-activedescendant');
      if (openMenu && openMenu.trigger === trigger) openMenu = null;
      window.removeEventListener('resize', CloseListOnResize);
      window.removeEventListener('scroll', CloseListOnOutsideScroll, true);
      document.removeEventListener('pointerdown', CloseListOnOutsidePress, true);
      if (returnFocus) trigger.focus();
    }
    // I close the list when the window changes size, because its position would no longer be right.
    function CloseListOnResize() { CloseList(false); }
    // I close the list when something other than the list scrolls, for the same reason.
    function CloseListOnOutsideScroll(event) { if (list && !list.contains(event.target)) CloseList(false); }
    // I close the list when the person presses anywhere outside the button and the list.
    function CloseListOnOutsidePress(event) { if (list && !list.contains(event.target) && !trigger.contains(event.target)) CloseList(false); }

    trigger.addEventListener('click', () => { if (list) CloseList(false); else OpenList(); });
    trigger.addEventListener('blur', () => { if (list) CloseList(false); });
    // Space activates a button when the key comes up, so I cancel that too, or the list would open and close at once.
    trigger.addEventListener('keyup', (event) => { if (event.key === ' ') event.preventDefault(); });
    trigger.addEventListener('keydown', (event) => {
      const key = event.key;
      if (!list) {
        if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ') { event.preventDefault(); OpenList(); }
        return;
      }
      if (key === 'Escape') { event.preventDefault(); event.stopPropagation(); CloseList(true); }
      else if (key === 'ArrowDown') { event.preventDefault(); MoveActiveOption(1); }
      else if (key === 'ArrowUp') { event.preventDefault(); MoveActiveOption(-1); }
      else if (key === 'Home') { event.preventDefault(); SetActiveOption(items.findIndex((entry) => !entry.disabled), true); }
      else if (key === 'End') { event.preventDefault(); for (let index = items.length - 1; index >= 0; index -= 1) { if (!items[index].disabled) { SetActiveOption(index, true); break; } } }
      else if (key === 'Enter' || key === ' ') { event.preventDefault(); ChooseOption(activeIndex); }
      else if (key === 'Tab') { CloseList(false); }
      else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        // Typing letters jumps to the next entry that starts with them.
        typed += key.toLowerCase();
        clearTimeout(typedTimer);
        typedTimer = setTimeout(() => { typed = ''; }, TypeAheadPauseMilliseconds);
        const start = typed.length === 1 ? activeIndex + 1 : activeIndex;
        for (let offset = 0; offset < items.length; offset += 1) {
          const index = (start + offset + items.length) % items.length;
          if (!items[index].disabled && items[index].element.textContent.trim().toLowerCase().startsWith(typed)) { SetActiveOption(index, true); break; }
        }
      }
    });

    menus.set(select, {
      destroy() {
        CloseList(false);
        observer.disconnect();
        select.removeEventListener('change', SyncButtonWithSelect);
        if (form) form.removeEventListener('reset', onReset);
        labels.forEach((item) => item.removeEventListener('click', onLabelClick));
        delete select.value;
        delete select.selectedIndex;
        delete select.focus;
        select.classList.remove('select-menu-native');
        select.removeAttribute('aria-hidden');
        select.removeAttribute('tabindex');
        trigger.remove();
        menus.delete(select);
      },
    });
    SyncButtonWithSelect();
  }

  // I upgrade the node itself if it is a select, and every select inside it.
  function UpgradeSelectsWithin(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.matches('select')) UpgradeSelect(node);
    node.querySelectorAll('select').forEach(UpgradeSelect);
  }

  // Pages build and replace their lists while they run, so I watch for lists being added to or removed from the page.
  new MutationObserver((records) => {
    records.forEach((record) => {
      record.removedNodes.forEach((node) => {
        if (node.nodeType !== 1) return;
        const removed = node.matches('select') ? [node] : [];
        node.querySelectorAll('select').forEach((select) => removed.push(select));
        removed.forEach((select) => { if (!select.isConnected && menus.has(select)) menus.get(select).destroy(); });
      });
      record.addedNodes.forEach(UpgradeSelectsWithin);
    });
  }).observe(document.body, { childList: true, subtree: true });
  UpgradeSelectsWithin(document.body);
})();
