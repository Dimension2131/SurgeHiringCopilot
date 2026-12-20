'use strict';

// I run the My availability page, where a staff member marks and removes their own busy time. The server sends the working
// days and the start hours that are allowed, so the page only ever offers choices it will accept. The person picks a day in a
// month calendar, marks hours on a strip (first hour, then last hour, or a mouse drag), and sends one block. The three
// drop-downs of the older form stay under "Enter an exact time".
(function SetUpAvailabilityPage() {
  const pageError = document.getElementById('page-error');
  const profileNotice = document.getElementById('profile-notice');
  const loadingMessage = document.getElementById('availability-loading');
  const loadingSkeleton = document.getElementById('availability-skeleton');
  const layout = document.getElementById('availability-layout');
  const upcomingSection = document.getElementById('upcoming-section');
  const calendarGrid = document.getElementById('calendar-grid');
  const calendarTitle = document.getElementById('calendar-title');
  const previousButton = document.getElementById('calendar-previous');
  const nextButton = document.getElementById('calendar-next');
  const dayTitle = document.getElementById('day-title');
  const hourStrip = document.getElementById('hour-strip');
  const selectionBar = document.getElementById('selection-bar');
  const selectionText = document.getElementById('selection-text');
  const markButton = document.getElementById('mark-busy-button');
  const clearButton = document.getElementById('clear-selection-button');
  const dayBlocks = document.getElementById('day-blocks');
  const availabilityForm = document.getElementById('availability-form');
  const dateSelect = document.getElementById('busyDate');
  const startSelect = document.getElementById('startTime');
  const lengthSelect = document.getElementById('lengthHours');
  const addButton = document.getElementById('add-button');
  const emptyMessage = document.getElementById('busy-empty');
  const upcomingWrap = document.getElementById('busy-table');
  const upcomingList = document.getElementById('busy-rows');
  const FieldNames = ['busyDate', 'startTime', 'lengthHours'];
  const ShortestLengthHours = 1;
  const MonthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // The week starts on Monday, as on the Holidays page.
  const WeekdayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const DaysInWeek = 7;
  const FirstWeekendColumn = 5;
  const MonthsInYear = 12;

  let listing = null;
  let selectableSet = new Set();
  let firstMonth = null;
  let lastMonth = null;
  let viewYear = 0;
  let viewMonthIndex = 0;
  let selectedDate = '';
  let focusedDate = '';
  // The hours picked on the strip, as positions in listing.startOptions. "stage" is none, anchor (one hour) or range (two ends).
  let pick = { stage: 'none', anchor: -1, from: -1, to: -1 };
  let drag = null;
  let suppressNextClick = false;
  // Blocks whose delete is waiting out its Undo time: they are left out of the calendar and the strip at once.
  const pendingDeletes = new Set();

  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I build elements with textContent, so typed text is never run as code.
  function CreateElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  // ----- dates (UTC, so the browser's time zone stays out of it) -----
  function ParseIsoDate(isoDate) {
    const parts = isoDate.split('-').map(Number);
    return { year: parts[0], monthIndex: parts[1] - 1, day: parts[2] };
  }
  function FormatIsoDate(year, monthIndex, day) {
    return new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);
  }
  function AddDays(isoDate, dayCount) {
    const parts = ParseIsoDate(isoDate);
    return FormatIsoDate(parts.year, parts.monthIndex, parts.day + dayCount);
  }
  function GetWeekdayColumn(isoDate) {
    const parts = ParseIsoDate(isoDate);
    return (new Date(Date.UTC(parts.year, parts.monthIndex, parts.day)).getUTCDay() + 6) % DaysInWeek;
  }
  function CountDaysInMonth(year, monthIndex) {
    return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  }
  function MonthNumber(isoDate) {
    const parts = ParseIsoDate(isoDate);
    return parts.year * MonthsInYear + parts.monthIndex;
  }
  function MoveByMonths(isoDate, monthCount) {
    const parts = ParseIsoDate(isoDate);
    const target = new Date(Date.UTC(parts.year, parts.monthIndex + monthCount, 1));
    const day = Math.min(parts.day, CountDaysInMonth(target.getUTCFullYear(), target.getUTCMonth()));
    return FormatIsoDate(target.getUTCFullYear(), target.getUTCMonth(), day);
  }

  // I write a "YYYY-MM-DD" date the way people read it, such as "Mon, 11 Jan 2027".
  function FormatDateLabel(isoDate) {
    return new Date(isoDate + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  // The same without the year, for the list of what is coming up.
  function FormatShortDateLabel(isoDate) {
    return new Date(isoDate + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  }
  // I write a length as "1 hour" or "3 hours".
  function FormatLengthLabel(lengthHours) {
    return lengthHours + (lengthHours === ShortestLengthHours ? ' hour' : ' hours');
  }
  function HourOf(startTime) {
    return Number(startTime.split(':')[0]);
  }
  function BlockKey(block) {
    return block.busyDate + '|' + block.startTime;
  }

  // ----- what is busy -----
  function LiveBlocks() {
    return listing.blocks.filter((block) => !pendingDeletes.has(BlockKey(block)));
  }
  function BlocksOn(isoDate) {
    return LiveBlocks().filter((block) => block.busyDate === isoDate);
  }
  function BusyHoursOn(isoDate) {
    return BlocksOn(isoDate).reduce((total, block) => total + block.lengthHours, 0);
  }
  // I say, for each start hour of the day, whether a block covers it.
  function BusyFlagsOn(isoDate) {
    const flags = listing.startOptions.map(() => false);
    BlocksOn(isoDate).forEach((block) => {
      const firstHour = HourOf(block.startTime);
      for (let hour = firstHour; hour < firstHour + block.lengthHours; hour += 1) {
        const index = listing.startOptions.findIndex((option) => HourOf(option.startTime) === hour);
        if (index >= 0) flags[index] = true;
      }
    });
    return flags;
  }

  // ----- drop-downs of the exact-time form -----
  function HideFieldErrors() {
    FieldNames.forEach((fieldName) => Surge.HideText(document.getElementById(fieldName + '-error')));
  }
  function FillSelect(select, options) {
    const previousValue = select.value;
    select.replaceChildren(...options.map((option) => {
      const element = CreateElement('option', '', option.label);
      element.value = option.value;
      return element;
    }));
    if (options.some((option) => option.value === previousValue)) select.value = previousValue;
  }
  function FillLengthChoices() {
    const chosenStart = listing.startOptions.find((option) => option.startTime === startSelect.value);
    const longestLengthHours = chosenStart ? chosenStart.maxLengthHours : ShortestLengthHours;
    const lengths = [];
    for (let lengthHours = ShortestLengthHours; lengthHours <= longestLengthHours; lengthHours += 1) {
      lengths.push({ value: String(lengthHours), label: FormatLengthLabel(lengthHours) });
    }
    FillSelect(lengthSelect, lengths);
  }
  function FillFormChoices() {
    FillSelect(dateSelect, listing.selectableDates.map((isoDate) => ({ value: isoDate, label: FormatDateLabel(isoDate) })));
    FillSelect(startSelect, listing.startOptions.map((option) => ({ value: option.startTime, label: option.startTime })));
    FillLengthChoices();
    if (selectedDate && selectableSet.has(selectedDate)) dateSelect.value = selectedDate;
  }

  // ----- the month calendar -----
  function ShowMonthOfDate(isoDate) {
    const parts = ParseIsoDate(isoDate);
    viewYear = parts.year;
    viewMonthIndex = parts.monthIndex;
  }
  function DescribeDay(isoDate) {
    const hours = BusyHoursOn(isoDate);
    if (!selectableSet.has(isoDate)) return FormatDateLabel(isoDate) + ', not available';
    return FormatDateLabel(isoDate) + (hours > 0 ? ', busy ' + FormatLengthLabel(hours) : ', free');
  }
  function BuildDayButton(isoDate, tabStopDate) {
    const classNames = ['calendar-day'];
    const isOn = selectableSet.has(isoDate);
    if (!isOn) classNames.push('is-off');
    if (isoDate === listing.todayDate) classNames.push('is-today');
    if (isoDate === selectedDate) classNames.push('is-selected');
    if (GetWeekdayColumn(isoDate) >= FirstWeekendColumn) classNames.push('is-weekend');
    const button = CreateElement('button', classNames.join(' '));
    button.type = 'button';
    button.dataset.date = isoDate;
    button.tabIndex = isoDate === tabStopDate ? 0 : -1;
    button.setAttribute('aria-label', DescribeDay(isoDate));
    if (!isOn) button.setAttribute('aria-disabled', 'true');
    button.appendChild(CreateElement('span', 'calendar-day-number', String(ParseIsoDate(isoDate).day)));
    const hours = isOn ? BusyHoursOn(isoDate) : 0;
    if (hours > 0) {
      const badge = CreateElement('span', 'calendar-busy', hours + 'h');
      badge.setAttribute('aria-hidden', 'true');
      button.appendChild(badge);
    }
    return button;
  }
  function PickTabStopDate() {
    const monthStart = FormatIsoDate(viewYear, viewMonthIndex, 1);
    const inMonth = (isoDate) => isoDate && MonthNumber(isoDate) === MonthNumber(monthStart);
    if (inMonth(focusedDate)) return focusedDate;
    if (inMonth(selectedDate)) return selectedDate;
    return monthStart;
  }
  function RenderCalendar() {
    calendarTitle.textContent = MonthNames[viewMonthIndex] + ' ' + viewYear;
    const viewNumber = viewYear * MonthsInYear + viewMonthIndex;
    previousButton.disabled = viewNumber <= firstMonth;
    nextButton.disabled = viewNumber >= lastMonth;
    calendarGrid.replaceChildren();
    const headerRow = CreateElement('div', 'calendar-week calendar-head');
    headerRow.setAttribute('role', 'row');
    WeekdayNames.forEach((weekdayName) => {
      const cell = CreateElement('div', 'calendar-weekday', weekdayName.slice(0, 3));
      cell.setAttribute('role', 'columnheader');
      cell.setAttribute('aria-label', weekdayName);
      headerRow.appendChild(cell);
    });
    calendarGrid.appendChild(headerRow);
    const tabStopDate = PickTabStopDate();
    const leadingBlanks = GetWeekdayColumn(FormatIsoDate(viewYear, viewMonthIndex, 1));
    const dayCount = CountDaysInMonth(viewYear, viewMonthIndex);
    const weekCount = Math.ceil((leadingBlanks + dayCount) / DaysInWeek);
    for (let weekIndex = 0; weekIndex < weekCount; weekIndex += 1) {
      const week = CreateElement('div', 'calendar-week');
      week.setAttribute('role', 'row');
      for (let column = 0; column < DaysInWeek; column += 1) {
        const dayNumber = weekIndex * DaysInWeek + column - leadingBlanks + 1;
        const cell = CreateElement('div', 'calendar-cell');
        cell.setAttribute('role', 'gridcell');
        if (dayNumber >= 1 && dayNumber <= dayCount) {
          const isoDate = FormatIsoDate(viewYear, viewMonthIndex, dayNumber);
          if (isoDate === selectedDate) cell.setAttribute('aria-selected', 'true');
          cell.appendChild(BuildDayButton(isoDate, tabStopDate));
        } else {
          cell.classList.add('calendar-blank');
        }
        week.appendChild(cell);
      }
      calendarGrid.appendChild(week);
    }
  }
  // I clamp a date to the months the calendar covers, then show its month.
  function FocusDate(isoDate) {
    if (MonthNumber(isoDate) < firstMonth || MonthNumber(isoDate) > lastMonth) return;
    focusedDate = isoDate;
    ShowMonthOfDate(isoDate);
    RenderCalendar();
    const button = calendarGrid.querySelector('[data-date="' + isoDate + '"]');
    if (button) button.focus();
  }
  function HandleCalendarKey(event) {
    const dayButton = event.target.closest('[data-date]');
    if (!dayButton || event.altKey || event.ctrlKey || event.metaKey) return;
    const current = dayButton.dataset.date;
    const column = GetWeekdayColumn(current);
    const targets = {
      ArrowLeft: AddDays(current, -1),
      ArrowRight: AddDays(current, 1),
      ArrowUp: AddDays(current, -DaysInWeek),
      ArrowDown: AddDays(current, DaysInWeek),
      Home: AddDays(current, -column),
      End: AddDays(current, DaysInWeek - 1 - column),
      PageUp: MoveByMonths(current, event.shiftKey ? -MonthsInYear : -1),
      PageDown: MoveByMonths(current, event.shiftKey ? MonthsInYear : 1),
    };
    if (!targets[event.key]) return;
    event.preventDefault();
    FocusDate(targets[event.key]);
  }
  function HandleCalendarClick(event) {
    const dayButton = event.target.closest('[data-date]');
    if (!dayButton || !selectableSet.has(dayButton.dataset.date)) return;
    const isoDate = dayButton.dataset.date;
    ChooseDate(isoDate, false);
    // The calendar is drawn again, so keyboard focus goes back to the day that was chosen.
    const chosen = calendarGrid.querySelector('[data-date="' + isoDate + '"]');
    if (chosen) chosen.focus({ preventScroll: true });
  }
  function MoveMonth(monthCount) {
    const target = MoveByMonths(FormatIsoDate(viewYear, viewMonthIndex, 1), monthCount);
    if (MonthNumber(target) < firstMonth || MonthNumber(target) > lastMonth) return;
    ShowMonthOfDate(target);
    focusedDate = '';
    RenderCalendar();
  }

  // ----- the chosen day: hour strip, picked range, blocks -----
  function ClearPick() {
    pick = { stage: 'none', anchor: -1, from: -1, to: -1 };
  }
  function ChooseDate(isoDate, keepPick) {
    selectedDate = isoDate;
    focusedDate = isoDate;
    if (!keepPick) ClearPick();
    ShowMonthOfDate(isoDate);
    if (listing.canAddBusyTime && selectableSet.has(isoDate)) dateSelect.value = isoDate;
    RenderCalendar();
    RenderDay();
  }
  function RunIsFree(flags, a, b) {
    for (let index = Math.min(a, b); index <= Math.max(a, b); index += 1) if (flags[index]) return false;
    return true;
  }
  function BuildHourStrip() {
    hourStrip.replaceChildren();
    listing.startOptions.forEach((option, index) => {
      const slot = CreateElement('button', 'hour-slot');
      slot.type = 'button';
      slot.dataset.index = String(index);
      slot.appendChild(CreateElement('span', 'hour-slot-time', option.startTime));
      slot.appendChild(CreateElement('span', 'hour-slot-state'));
      hourStrip.appendChild(slot);
    });
  }
  // I set each hour's look and words from what is busy and what is picked; the buttons stay in place so a drag is not broken.
  function UpdateHourStrip() {
    const flags = BusyFlagsOn(selectedDate);
    const low = pick.stage === 'none' ? -1 : Math.min(pick.from, pick.to);
    const high = pick.stage === 'none' ? -1 : Math.max(pick.from, pick.to);
    Array.from(hourStrip.children).forEach((slot, index) => {
      const option = listing.startOptions[index];
      const isBusy = flags[index];
      const isPicked = !isBusy && index >= low && index <= high;
      slot.classList.toggle('is-busy', isBusy);
      slot.classList.toggle('is-picked', isPicked);
      slot.setAttribute('aria-pressed', isPicked ? 'true' : 'false');
      if (isBusy) slot.setAttribute('aria-disabled', 'true'); else slot.removeAttribute('aria-disabled');
      slot.querySelector('.hour-slot-state').textContent = isBusy ? 'Busy' : (isPicked ? 'Picked' : '');
      const endTime = String(HourOf(option.startTime) + 1).padStart(2, '0') + ':00';
      slot.setAttribute('aria-label', option.startTime + ' to ' + endTime + (isBusy ? ', busy' : (isPicked ? ', picked' : ', free')));
    });
    if (pick.stage === 'none') {
      selectionBar.hidden = true;
      return;
    }
    const firstOption = listing.startOptions[low];
    const lastOption = listing.startOptions[high];
    const length = high - low + 1;
    const endTime = String(HourOf(lastOption.startTime) + 1).padStart(2, '0') + ':00';
    selectionText.textContent = 'Picked ' + firstOption.startTime + ' to ' + endTime + ' (' + FormatLengthLabel(length) + ').'
      + (pick.stage === 'anchor' ? ' Tap another hour to make it longer.' : '');
    selectionBar.hidden = false;
  }
  function PickHour(index) {
    const flags = BusyFlagsOn(selectedDate);
    if (flags[index]) return;
    Surge.HideText(pageError);
    if (pick.stage === 'none' || pick.stage === 'range') {
      pick = { stage: 'anchor', anchor: index, from: index, to: index };
    } else if (index === pick.anchor) {
      ClearPick();
    } else if (RunIsFree(flags, pick.anchor, index)) {
      pick = { stage: 'range', anchor: pick.anchor, from: pick.anchor, to: index };
    } else {
      pick = { stage: 'anchor', anchor: index, from: index, to: index };
    }
    UpdateHourStrip();
  }
  function HandleStripClick(event) {
    const slot = event.target.closest('.hour-slot');
    if (!slot) return;
    if (suppressNextClick) { suppressNextClick = false; return; }
    PickHour(Number(slot.dataset.index));
  }
  // A mouse drag from one hour to another picks the range at once; touch uses the two taps.
  function HandleStripPointerDown(event) {
    if (event.pointerType === 'touch' || event.button !== 0) return;
    const slot = event.target.closest('.hour-slot');
    if (!slot || slot.classList.contains('is-busy')) return;
    drag = { from: Number(slot.dataset.index), moved: false };
  }
  function HandleStripPointerOver(event) {
    if (!drag || event.buttons !== 1) return;
    const slot = event.target.closest('.hour-slot');
    if (!slot) return;
    const index = Number(slot.dataset.index);
    const flags = BusyFlagsOn(selectedDate);
    if (index === drag.from && !drag.moved) return;
    if (!RunIsFree(flags, drag.from, index)) return;
    drag.moved = true;
    pick = { stage: 'range', anchor: drag.from, from: drag.from, to: index };
    UpdateHourStrip();
  }
  function EndDrag() {
    if (drag && drag.moved) suppressNextClick = true;
    drag = null;
  }
  function HandleStripKey(event) {
    const slots = Array.from(hourStrip.children);
    const currentIndex = slots.indexOf(event.target.closest('.hour-slot'));
    if (event.key === 'Escape') { ClearPick(); UpdateHourStrip(); return; }
    if (currentIndex < 0) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[event.key];
    if (!step) return;
    const target = slots[currentIndex + step];
    if (target) { event.preventDefault(); target.focus(); }
  }

  function BuildBlockChip(block) {
    const chip = CreateElement('li', 'busy-chip');
    chip.dataset.blockKey = BlockKey(block);
    chip.appendChild(CreateElement('span', 'busy-chip-time', block.startTime + ' to ' + block.endTime));
    const remove = CreateElement('button', 'chip-remove', 'Remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove busy time on ' + FormatDateLabel(block.busyDate) + ' at ' + block.startTime);
    remove.addEventListener('click', () => DeleteWithUndo(block));
    chip.appendChild(remove);
    return chip;
  }
  function RenderDayBlocks() {
    dayBlocks.replaceChildren(...BlocksOn(selectedDate).map(BuildBlockChip));
  }
  function RenderDay() {
    dayTitle.textContent = FormatDateLabel(selectedDate) + (selectedDate === listing.todayDate ? ' (today)' : '');
    UpdateHourStrip();
    RenderDayBlocks();
  }

  // ----- delete with Undo -----
  // The block leaves the calendar and the strip at once, and its chips shrink away; the delete is only sent when the Undo time is up.
  function ChipsFor(block) {
    return Array.from(document.querySelectorAll('[data-block-key="' + BlockKey(block) + '"]'));
  }
  function DeleteWithUndo(block) {
    const key = BlockKey(block);
    pendingDeletes.add(key);
    ChipsFor(block).forEach((chip) => Surge.CollapseRow(chip));
    RenderCalendar();
    UpdateHourStrip();
    Surge.ShowUndoNotice('Removed busy time on ' + FormatDateLabel(block.busyDate) + ' at ' + block.startTime + '.', {
      onUndo: () => {
        pendingDeletes.delete(key);
        ChipsFor(block).forEach((chip) => Surge.RestoreRow(chip));
        RenderCalendar();
        UpdateHourStrip();
      },
      onCommit: async (options) => {
        try {
          const result = await Surge.SendJson('DELETE', '/api/availability/' + encodeURIComponent(block.busyDate) + '/' + encodeURIComponent(block.startTime), {}, options);
          pendingDeletes.delete(key);
          if (result.status !== 200) {
            ChipsFor(block).forEach((chip) => { chip.hidden = false; });
            RenderCalendar();
            UpdateHourStrip();
            Surge.ShowText(pageError, (result.data && result.data.error) || 'Something went wrong. Please try again.');
            return;
          }
          await LoadAvailability();
        } catch (error) {
          pendingDeletes.delete(key);
          ChipsFor(block).forEach((chip) => { chip.hidden = false; });
          RenderCalendar();
          UpdateHourStrip();
          ReportConnectionProblem(error);
        }
      },
    });
  }

  // ----- coming up: one line per day -----
  function RenderUpcoming() {
    const blocks = LiveBlocks();
    const byDate = new Map();
    blocks.forEach((block) => {
      if (!byDate.has(block.busyDate)) byDate.set(block.busyDate, []);
      byDate.get(block.busyDate).push(block);
    });
    emptyMessage.hidden = blocks.length > 0;
    upcomingWrap.hidden = blocks.length === 0;
    upcomingList.replaceChildren(...Array.from(byDate.keys()).sort().map((isoDate) => {
      const item = CreateElement('li', 'busy-day');
      const label = CreateElement('button', 'busy-day-label', FormatShortDateLabel(isoDate));
      label.type = 'button';
      label.setAttribute('aria-label', 'Show ' + FormatDateLabel(isoDate) + ' in the calendar');
      label.addEventListener('click', () => {
        if (!layout.hidden) {
          ChooseDate(isoDate, false);
          dayTitle.scrollIntoView({ block: 'nearest' });
        }
      });
      item.appendChild(label);
      const chips = CreateElement('ul', 'busy-chips');
      byDate.get(isoDate).forEach((block) => chips.appendChild(BuildBlockChip(block)));
      item.appendChild(chips);
      return item;
    }));
  }

  // I draw the page from the latest answer.
  function Render() {
    loadingMessage.hidden = true;
    loadingSkeleton.hidden = true;
    const canAdd = listing.canAddBusyTime;
    if (canAdd) {
      profileNotice.hidden = true;
    } else {
      Surge.ShowText(profileNotice, listing.notice);
    }
    layout.hidden = !canAdd;
    availabilityForm.hidden = !canAdd;
    upcomingSection.hidden = false;
    if (canAdd) {
      selectableSet = new Set(listing.selectableDates);
      firstMonth = MonthNumber(listing.selectableDates[0] || listing.todayDate);
      lastMonth = MonthNumber(listing.selectableDates[listing.selectableDates.length - 1] || listing.todayDate);
      if (!selectedDate || !selectableSet.has(selectedDate)) {
        selectedDate = selectableSet.has(listing.todayDate) ? listing.todayDate : listing.selectableDates[0];
        ShowMonthOfDate(selectedDate);
      }
      FillFormChoices();
      if (hourStrip.children.length !== listing.startOptions.length) BuildHourStrip();
      ClearPickIfBusy();
      RenderCalendar();
      RenderDay();
    }
    RenderUpcoming();
  }
  function ClearPickIfBusy() {
    if (pick.stage === 'none') return;
    const flags = BusyFlagsOn(selectedDate);
    if (!RunIsFree(flags, pick.from, pick.to)) ClearPick();
  }

  // I load the person's busy time and choices from the server.
  async function LoadAvailability() {
    const result = await Surge.GetJson('/api/availability');
    if (result.status === 403) {
      window.location.replace('/no-access');
      return;
    }
    if (result.status !== 200) {
      loadingMessage.hidden = true;
      loadingSkeleton.hidden = true;
      Surge.ShowRetryableError(pageError, "We couldn't load your availability.", Surge.IsRetryableStatus(result.status) ? RetryLoadAvailability : null);
      return;
    }
    Surge.HideText(pageError);
    listing = result.data;
    Render();
  }

  // I send the picked hours as one block and show either the refusal or the updated page.
  async function SubmitPickedHours() {
    if (pick.stage === 'none') return;
    Surge.HideText(pageError);
    const low = Math.min(pick.from, pick.to);
    const high = Math.max(pick.from, pick.to);
    const payload = { busyDate: selectedDate, startTime: listing.startOptions[low].startTime, lengthHours: high - low + 1 };
    await Surge.RunWithButtonDisabled(markButton, async () => {
      const result = await Surge.PostJson('/api/availability', payload);
      if (result.status === 201) {
        ClearPick();
        Surge.ShowSuccessNotice('Busy time added.');
        await LoadAvailability();
        return;
      }
      const fields = (result.data && result.data.fields) || {};
      const firstField = Object.keys(fields)[0];
      Surge.ShowText(pageError, (firstField && fields[firstField]) || (result.data && result.data.error) || 'Something went wrong. Please try again.');
    });
  }

  // I send a block typed into the exact-time form and show either the refusal or the updated list.
  async function SubmitBusyTime(event) {
    event.preventDefault();
    HideFieldErrors();
    Surge.HideText(pageError);
    await Surge.RunWithButtonDisabled(addButton, async () => {
      const payload = { busyDate: dateSelect.value, startTime: startSelect.value, lengthHours: Number(lengthSelect.value) };
      const result = await Surge.PostJson('/api/availability', payload);
      if (result.status === 201) {
        Surge.ShowSuccessNotice('Busy time added.');
        await LoadAvailability();
        return;
      }
      const fields = (result.data && result.data.fields) || {};
      FieldNames.filter((fieldName) => fields[fieldName]).forEach((fieldName) => {
        Surge.ShowText(document.getElementById(fieldName + '-error'), fields[fieldName]);
      });
      if (Object.keys(fields).length === 0) {
        Surge.ShowText(pageError, (result.data && result.data.error) || 'Something went wrong. Please try again.');
      }
    });
  }

  // I sign the person out and return to the first page, even if the request fails.
  async function SignOut() {
    try {
      await Surge.PostJson('/api/auth/logout', {});
    } finally {
      window.location.replace('/');
    }
  }

  // I run the load again from the Retry button. A second failure draws its own message, so I never throw.
  async function RetryLoadAvailability() {
    try {
      await LoadAvailability();
    } catch (error) {
      Surge.ShowRetryableError(pageError, "We couldn't reach the server.", RetryLoadAvailability);
    }
  }

  // I report a lost connection in words instead of failing silently.
  function ReportConnectionProblem() {
    Surge.ShowText(pageError, "We couldn't reach the server. Please check your connection and try again.");
  }

  function ShowLoadFailure() {
    loadingMessage.hidden = true;
    loadingSkeleton.hidden = true;
    Surge.ShowRetryableError(pageError, "We couldn't reach the server.", RetryLoadAvailability);
  }

  availabilityForm.addEventListener('submit', (event) => SubmitBusyTime(event).catch(ReportConnectionProblem));
  startSelect.addEventListener('change', FillLengthChoices);
  dateSelect.addEventListener('change', () => { if (selectableSet.has(dateSelect.value)) ChooseDate(dateSelect.value, false); });
  calendarGrid.addEventListener('click', HandleCalendarClick);
  calendarGrid.addEventListener('keydown', HandleCalendarKey);
  previousButton.addEventListener('click', () => MoveMonth(-1));
  nextButton.addEventListener('click', () => MoveMonth(1));
  hourStrip.addEventListener('click', HandleStripClick);
  hourStrip.addEventListener('pointerdown', HandleStripPointerDown);
  hourStrip.addEventListener('pointerover', HandleStripPointerOver);
  hourStrip.addEventListener('keydown', HandleStripKey);
  document.addEventListener('pointerup', EndDrag);
  document.addEventListener('pointercancel', EndDrag);
  markButton.addEventListener('click', () => SubmitPickedHours().catch(ReportConnectionProblem));
  clearButton.addEventListener('click', () => { ClearPick(); UpdateHourStrip(); });
  document.getElementById('signout').addEventListener('click', SignOut);
  LoadAvailability().catch(ShowLoadFailure);
})();
