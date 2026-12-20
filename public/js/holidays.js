'use strict';

// I run the Holidays page, where the IT admin edits holidays and picks which types block interviews. The holidays
// are drawn on a month calendar; clicking a date fills the form, and a short list under the calendar names the
// holidays of the month on show and carries the Edit and Delete buttons.
(function SetUpHolidaysPage() {
  const pageError = document.getElementById('page-error');
  const holidayForm = document.getElementById('holiday-form');
  const blockingForm = document.getElementById('blocking-form');
  const dateInput = document.getElementById('holidayDate');
  const nameInput = document.getElementById('name');
  const yearSelect = document.getElementById('year');
  const saveButton = document.getElementById('save-button');
  const cancelButton = document.getElementById('cancel-button');
  const calendarGrid = document.getElementById('calendar-grid');
  const calendarTitle = document.getElementById('calendar-title');
  const FieldNames = ['holidayDate', 'name', 'holidayTypes'];
  const MonthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // The week starts on Monday, the way a Sri Lankan calendar is usually printed.
  const WeekdayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const DaysInWeek = 7;
  const FirstWeekendColumn = 5;
  const MonthsInYear = 12;
  const IsoDatePattern = /^\d{4}-\d{2}-\d{2}$/;

  let listing = null;
  let holidaysByDate = new Map();
  let editedHolidayId = null;
  let viewYear = 0;
  let viewMonthIndex = 0;
  let selectedDate = '';
  let focusedDate = '';

  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I build elements with textContent, so typed text is never run as code.
  function CreateElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  // ---------- Dates ----------
  // I work with plain "YYYY-MM-DD" text and UTC maths, so the browser's own time zone can never shift a day.

  // I turn a year, a month index (0 to 11) and a day into "YYYY-MM-DD". Days or months that overflow roll over.
  function FormatIsoDate(year, monthIndex, day) {
    return new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);
  }

  // I split "YYYY-MM-DD" into its numbers.
  function ParseIsoDate(isoDate) {
    const parts = isoDate.split('-').map(Number);
    return { year: parts[0], monthIndex: parts[1] - 1, day: parts[2] };
  }

  // I add (or take away) whole days from a date.
  function AddDays(isoDate, dayCount) {
    const parts = ParseIsoDate(isoDate);
    return FormatIsoDate(parts.year, parts.monthIndex, parts.day + dayCount);
  }

  // I say which weekday a date is, counting Monday as 0 and Sunday as 6.
  function GetWeekdayColumn(isoDate) {
    const parts = ParseIsoDate(isoDate);
    return (new Date(Date.UTC(parts.year, parts.monthIndex, parts.day)).getUTCDay() + 6) % DaysInWeek;
  }

  // I count the days of a month.
  function CountDaysInMonth(year, monthIndex) {
    return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  }

  // I give back the date one month before or after, keeping the day number where the month is long enough.
  function MoveByMonths(isoDate, monthCount) {
    const parts = ParseIsoDate(isoDate);
    const target = new Date(Date.UTC(parts.year, parts.monthIndex + monthCount, 1));
    const day = Math.min(parts.day, CountDaysInMonth(target.getUTCFullYear(), target.getUTCMonth()));
    return FormatIsoDate(target.getUTCFullYear(), target.getUTCMonth(), day);
  }

  // I say whether a date is before today (Sri Lanka time, as the server reports it).
  function IsPastDate(isoDate) {
    return isoDate < listing.todayDate;
  }

  // I say the first day of the month on show, which is where the keyboard starts when nothing is chosen.
  function FirstDayOfViewMonth() {
    return FormatIsoDate(viewYear, viewMonthIndex, 1);
  }

  // The month on show is kept in the address (?month=2027-03), so a reload or a shared link opens the same month. The
  // current month is the default and leaves the address clean. Changing month often must not fill the Back button.
  function WriteMonthToAddress() {
    const month = FormatIsoDate(viewYear, viewMonthIndex, 1).slice(0, 7);
    const isCurrent = listing && listing.todayDate.slice(0, 7) === month;
    Surge.PageState.Replace({ month: isCurrent ? '' : month });
    Surge.PageState.SetTitle(isCurrent ? '' : MonthNames[viewMonthIndex] + ' ' + viewYear);
  }

  // I read ?month=YYYY-MM and give back the year and month index, or null when it is missing or not a real month.
  function ReadMonthFromAddress(params) {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(params.get('month') || '');
    if (!match) return null;
    const year = Number(match[1]);
    return year >= 2000 && year <= 2100 ? { year, monthIndex: Number(match[2]) - 1 } : null;
  }

  // I show another month. Years run on from December to January, so the Year list may need a new entry.
  function ShowMonth(year, monthIndex) {
    const target = new Date(Date.UTC(year, monthIndex, 1));
    viewYear = target.getUTCFullYear();
    viewMonthIndex = target.getUTCMonth();
    WriteMonthToAddress();
    RenderYearChoices();
    RenderCalendar();
    RenderMonthList();
  }

  // I make sure a date is on show by moving to its month when it is in another one.
  function ShowMonthOfDate(isoDate) {
    const parts = ParseIsoDate(isoDate);
    if (parts.year !== viewYear || parts.monthIndex !== viewMonthIndex) ShowMonth(parts.year, parts.monthIndex);
    else RenderCalendar();
  }

  // ---------- Choices (switches for blocking types, chips for holiday types) ----------

  // I draw one real checkbox per holiday type, dressed as a switch or a chip. The checkbox stays in the page, so
  // the keyboard, form reset and screen readers work as they do for any checkbox.
  function RenderTypeChoices(container, kind) {
    container.replaceChildren();
    Object.entries(listing.holidayTypeLabels).forEach(([holidayType, label]) => {
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = holidayType;
      if (kind === 'switch') {
        checkbox.className = 'switch-input';
        checkbox.setAttribute('role', 'switch');
        const track = CreateElement('span', 'switch-track');
        track.setAttribute('aria-hidden', 'true');
        container.appendChild(CreateElement('label', 'switch')).append(checkbox, track, CreateElement('span', 'switch-text', label));
      } else {
        checkbox.className = 'chip-input';
        container.appendChild(CreateElement('label', 'chip')).append(checkbox, CreateElement('span', 'chip-text', label));
      }
    });
  }

  // I tick exactly the given types in a box.
  function TickTypes(container, holidayTypes) {
    container.querySelectorAll('input').forEach((checkbox) => { checkbox.checked = holidayTypes.includes(checkbox.value); });
  }

  // I list the types that are ticked in a box.
  function ReadTickedTypes(container) {
    return Array.from(container.querySelectorAll('input:checked')).map((checkbox) => checkbox.value);
  }

  // ---------- Loading ----------

  // I fetch the holidays and redraw the calendar, leaving whatever is being typed in the forms alone.
  async function LoadHolidays() {
    const result = await Surge.GetJson('/api/holidays');
    if (result.status === 403) {
      window.location.replace('/no-access');
      return;
    }
    if (result.status !== 200) {
      Surge.ShowRetryableError(pageError, "We couldn't load the holidays.", Surge.IsRetryableStatus(result.status) ? RetryLoadHolidays : null);
      return;
    }
    const isFirstLoad = listing === null;
    listing = result.data;
    holidaysByDate = new Map(listing.holidays.map((holiday) => [holiday.holidayDate, holiday]));
    if (isFirstLoad) {
      RenderTypeChoices(document.getElementById('blocking-choices'), 'switch');
      RenderTypeChoices(document.getElementById('holiday-choices'), 'chip');
      TickTypes(document.getElementById('blocking-choices'), listing.blockingTypes);
      TickTypes(document.getElementById('holiday-choices'), ['PUBLIC']);
      dateInput.min = listing.todayDate;
      const today = ParseIsoDate(listing.todayDate);
      viewYear = today.year;
      viewMonthIndex = today.monthIndex;
      const wanted = ReadMonthFromAddress(Surge.PageState.Read());
      if (wanted) { viewYear = wanted.year; viewMonthIndex = wanted.monthIndex; }
      focusedDate = listing.todayDate;
      WriteMonthToAddress();
      // Back or Forward onto another month of this page: show the month the address now names.
      Surge.PageState.OnPopState((query) => {
        const month = ReadMonthFromAddress(query) || { year: Number(listing.todayDate.slice(0, 4)), monthIndex: Number(listing.todayDate.slice(5, 7)) - 1 };
        if (month.year !== viewYear || month.monthIndex !== viewMonthIndex) ShowMonth(month.year, month.monthIndex);
      });
    }
    RenderYearChoices();
    RenderCalendar();
    RenderMonthList();
  }

  // I offer every year that has a holiday, the current one and the one on show.
  function RenderYearChoices() {
    const currentYear = listing.todayDate.slice(0, 4);
    const years = Array.from(new Set(listing.holidays.map((holiday) => holiday.holidayDate.slice(0, 4)).concat(currentYear, String(viewYear)))).sort();
    yearSelect.replaceChildren(...years.map((year) => new Option(year, year)));
    yearSelect.value = String(viewYear);
  }

  // ---------- The calendar ----------

  // I pick the date the keyboard lands on: the chosen date, else today, else the first of the month, when on show.
  function PickTabStopDate() {
    const monthPrefix = FormatIsoDate(viewYear, viewMonthIndex, 1).slice(0, 7);
    if (focusedDate.startsWith(monthPrefix)) return focusedDate;
    if (selectedDate.startsWith(monthPrefix)) return selectedDate;
    if (listing.todayDate.startsWith(monthPrefix)) return listing.todayDate;
    return FirstDayOfViewMonth();
  }

  // I write what a screen reader should say for one day: the date, the holiday and what it does to interviews.
  function DescribeDay(isoDate, holiday) {
    const parts = ParseIsoDate(isoDate);
    let text = WeekdayNames[GetWeekdayColumn(isoDate)] + ' ' + parts.day + ' ' + MonthNames[parts.monthIndex] + ' ' + parts.year;
    if (holiday) text += ', ' + holiday.name + (holiday.isBlocking ? ', blocks interviews' : ', does not block interviews');
    if (IsPastDate(isoDate)) text += ', past';
    return text;
  }

  // I build the button for one day of the month.
  function BuildDayButton(isoDate, tabStopDate) {
    const holiday = holidaysByDate.get(isoDate);
    const classNames = ['calendar-day'];
    if (holiday) classNames.push('has-holiday', holiday.isBlocking ? 'is-blocking' : 'is-open');
    if (IsPastDate(isoDate)) classNames.push('is-past');
    if (isoDate === listing.todayDate) classNames.push('is-today');
    if (isoDate === selectedDate) classNames.push('is-selected');
    if (GetWeekdayColumn(isoDate) >= FirstWeekendColumn) classNames.push('is-weekend');
    const button = CreateElement('button', classNames.join(' '));
    button.type = 'button';
    button.dataset.date = isoDate;
    button.tabIndex = isoDate === tabStopDate ? 0 : -1;
    button.setAttribute('aria-label', DescribeDay(isoDate, holiday));
    if (IsPastDate(isoDate)) button.setAttribute('aria-disabled', 'true');
    button.appendChild(CreateElement('span', 'calendar-day-number', String(ParseIsoDate(isoDate).day)));
    if (holiday) {
      const holidayName = CreateElement('span', 'calendar-day-name', holiday.name);
      holidayName.setAttribute('aria-hidden', 'true');
      button.appendChild(holidayName);
    }
    return button;
  }

  // I draw the month on show: a row of weekday names, then one row per week.
  function RenderCalendar() {
    calendarTitle.textContent = MonthNames[viewMonthIndex] + ' ' + viewYear;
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
    const leadingBlanks = GetWeekdayColumn(FirstDayOfViewMonth());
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

  // I put keyboard focus on one day, moving to its month first when needed.
  function FocusDate(isoDate) {
    focusedDate = isoDate;
    ShowMonthOfDate(isoDate);
    const button = calendarGrid.querySelector('[data-date="' + isoDate + '"]');
    if (button) button.focus();
  }

  // I handle the arrow keys, Home, End, Page Up and Page Down inside the calendar, as a date grid should.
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

  // I choose a date: an empty future date starts a new holiday, a holiday you may change opens for editing, and a
  // past date is only highlighted, because past holidays are kept as they are.
  function ChooseDate(isoDate) {
    selectedDate = isoDate;
    focusedDate = isoDate;
    const holiday = holidaysByDate.get(isoDate);
    if (IsPastDate(isoDate)) {
      RenderCalendar();
      return;
    }
    if (holiday && holiday.isEditable) {
      StartEditing(holiday);
      return;
    }
    if (editedHolidayId !== null) StopEditing();
    HideFieldErrors();
    dateInput.value = isoDate;
    RenderCalendar();
    nameInput.focus();
  }

  // ---------- The month list under the calendar ----------

  // I list the holidays of the month on show. Past rows say so in words and have no buttons.
  function RenderMonthList() {
    const rows = document.getElementById('holiday-rows');
    rows.replaceChildren();
    const monthPrefix = FirstDayOfViewMonth().slice(0, 7);
    const holidays = listing.holidays.filter((holiday) => holiday.holidayDate.startsWith(monthPrefix));
    document.getElementById('month-table').hidden = holidays.length === 0;
    document.getElementById('month-empty').hidden = holidays.length !== 0;
    holidays.forEach((holiday) => {
      const row = document.createElement('tr');
      if (!holiday.isEditable) row.className = 'past-row';
      const typeText = holiday.holidayTypes.map((holidayType) => listing.holidayTypeLabels[holidayType]).join(', ');
      row.append(
        CreateElement('td', '', holiday.holidayDate),
        CreateElement('td', '', holiday.name),
        CreateElement('td', '', typeText),
        CreateElement('td', '', holiday.isBlocking ? 'Yes' : 'No')
      );
      const actionCell = document.createElement('td');
      if (holiday.isEditable) {
        const editButton = CreateElement('button', 'ghost small', 'Edit');
        editButton.type = 'button';
        editButton.setAttribute('aria-label', 'Edit ' + holiday.name + ' on ' + holiday.holidayDate);
        editButton.addEventListener('click', () => StartEditing(holiday));
        const deleteButton = CreateElement('button', 'ghost small danger', 'Delete');
        deleteButton.type = 'button';
        deleteButton.setAttribute('aria-label', 'Delete ' + holiday.name + ' on ' + holiday.holidayDate);
        deleteButton.addEventListener('click', () => DeleteWithUndo(holiday, row));
        actionCell.append(editButton, ' ', deleteButton);
      } else {
        actionCell.textContent = 'Past';
      }
      row.appendChild(actionCell);
      rows.appendChild(row);
    });
  }

  // ---------- The form ----------

  // I clear the messages under the form's boxes.
  function HideFieldErrors() {
    FieldNames.forEach((fieldName) => Surge.HideText(document.getElementById(fieldName + '-error')));
  }

  // I put a holiday into the form so it can be changed, and mark its date on the calendar.
  function StartEditing(holiday) {
    editedHolidayId = holiday.id;
    selectedDate = holiday.holidayDate;
    focusedDate = holiday.holidayDate;
    HideFieldErrors();
    dateInput.value = holiday.holidayDate;
    nameInput.value = holiday.name;
    TickTypes(document.getElementById('holiday-choices'), holiday.holidayTypes);
    document.getElementById('holiday-form-title').textContent = 'Edit ' + holiday.name;
    saveButton.textContent = 'Save changes';
    cancelButton.hidden = false;
    ShowMonthOfDate(holiday.holidayDate);
    dateInput.focus();
  }

  // I return the form to "add a holiday".
  function StopEditing() {
    editedHolidayId = null;
    HideFieldErrors();
    holidayForm.reset();
    TickTypes(document.getElementById('holiday-choices'), ['PUBLIC']);
    document.getElementById('holiday-form-title').textContent = 'Add a holiday';
    saveButton.textContent = 'Add holiday';
    cancelButton.hidden = true;
  }

  // I follow a date typed into the form on the calendar, so both always agree.
  function FollowTypedDate() {
    if (!IsoDatePattern.test(dateInput.value)) return;
    selectedDate = dateInput.value;
    focusedDate = dateInput.value;
    ShowMonthOfDate(dateInput.value);
  }

  // I send a new or changed holiday and show any problems next to the boxes.
  async function SubmitHoliday(event) {
    event.preventDefault();
    HideFieldErrors();
    Surge.HideText(pageError);
    await Surge.RunWithButtonDisabled(saveButton, async () => {
      const payload = { holidayDate: dateInput.value, name: nameInput.value, holidayTypes: ReadTickedTypes(document.getElementById('holiday-choices')) };
      const result = editedHolidayId === null
        ? await Surge.PostJson('/api/holidays', payload)
        : await Surge.SendJson('PATCH', '/api/holidays/' + editedHolidayId, payload);
      if (result.status === 200 || result.status === 201) {
        StopEditing();
        selectedDate = payload.holidayDate;
        focusedDate = payload.holidayDate;
        Surge.ShowSuccessNotice('Holiday saved.');
        await LoadHolidays();
        ShowMonthOfDate(payload.holidayDate);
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

  // I delete without asking "are you sure": the row leaves the table at once and a notice offers Undo for a few seconds.
  // The delete is only sent when that time is up, so Undo simply shows the row again.
  function DeleteWithUndo(holiday, row) {
    Surge.CollapseRow(row);
    if (editedHolidayId === holiday.id) StopEditing();
    Surge.ShowUndoNotice('Deleted ' + holiday.name + ' (' + holiday.holidayDate + ').', {
      onUndo: () => { Surge.RestoreRow(row); },
      onCommit: async (options) => {
        const result = await Surge.SendJson('DELETE', '/api/holidays/' + holiday.id, {}, options);
        if (result.status !== 200) {
          row.hidden = false;
          Surge.ShowText(pageError, (result.data && result.data.error) || 'Something went wrong. Please try again.');
          return;
        }
        await LoadHolidays();
      },
    });
  }

  // I save the blocking types, then redraw so the "Blocks interviews" marks are right.
  async function SubmitBlockingTypes(event) {
    event.preventDefault();
    const blockingError = document.getElementById('blocking-error');
    Surge.HideText(blockingError);
    await Surge.RunWithButtonDisabled(document.getElementById('blocking-button'), async () => {
      const holidayTypes = ReadTickedTypes(document.getElementById('blocking-choices'));
      const result = await Surge.PostJson('/api/holidays/blocking-types', { holidayTypes });
      if (result.status !== 200) {
        Surge.ShowText(blockingError, (result.data && result.data.error) || 'Something went wrong. Please try again.');
        return;
      }
      Surge.ShowSuccessNotice('Blocking types saved.');
      await LoadHolidays();
    });
  }

  // I sign out and go to the sign-in page even if the call fails.
  async function SignOut() {
    try {
      await Surge.PostJson('/api/auth/logout', {});
    } finally {
      window.location.replace('/');
    }
  }

  // I run the load again from the Retry button. A second failure draws its own message, so I never throw.
  async function RetryLoadHolidays() {
    try {
      await LoadHolidays();
    } catch (error) {
      Surge.ShowRetryableError(pageError, "We couldn't reach the server.", RetryLoadHolidays);
    }
  }

  // I report a lost connection in words instead of failing silently.
  function ReportConnectionProblem() {
    Surge.ShowText(pageError, "We couldn't reach the server. Please check your connection and try again.");
  }

  holidayForm.addEventListener('submit', (event) => SubmitHoliday(event).catch(ReportConnectionProblem));
  blockingForm.addEventListener('submit', (event) => SubmitBlockingTypes(event).catch(ReportConnectionProblem));
  cancelButton.addEventListener('click', StopEditing);
  dateInput.addEventListener('change', FollowTypedDate);
  // I ignore an empty or broken year, because a year of 0 would jump the calendar back to 1900.
  yearSelect.addEventListener('change', () => {
    const chosenYear = Number(yearSelect.value);
    if (chosenYear > 0) ShowMonth(chosenYear, viewMonthIndex);
  });
  document.getElementById('calendar-previous').addEventListener('click', () => ShowMonth(viewYear, viewMonthIndex - 1));
  document.getElementById('calendar-next').addEventListener('click', () => ShowMonth(viewYear, viewMonthIndex + 1));
  calendarGrid.addEventListener('keydown', HandleCalendarKey);
  calendarGrid.addEventListener('click', (event) => {
    const dayButton = event.target.closest('[data-date]');
    if (dayButton) ChooseDate(dayButton.dataset.date);
  });
  document.getElementById('signout').addEventListener('click', SignOut);
  LoadHolidays().catch(() => Surge.ShowRetryableError(pageError, "We couldn't reach the server.", RetryLoadHolidays));
})();
