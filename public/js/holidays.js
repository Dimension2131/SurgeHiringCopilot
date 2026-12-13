'use strict';

// I run the Holidays page, where the IT admin edits holidays and picks which types block interviews.
(function SetUpHolidaysPage() {
  const pageError = document.getElementById('page-error');
  const pageStatus = document.getElementById('page-status');
  const holidayForm = document.getElementById('holiday-form');
  const blockingForm = document.getElementById('blocking-form');
  const dateInput = document.getElementById('holidayDate');
  const nameInput = document.getElementById('name');
  const yearSelect = document.getElementById('year');
  const saveButton = document.getElementById('save-button');
  const cancelButton = document.getElementById('cancel-button');
  const FieldNames = ['holidayDate', 'name', 'holidayTypes'];

  let listing = null;
  let editedHolidayId = null;

  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I build elements with textContent, so typed text is never run as code.
  function CreateElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  // I draw one checkbox per holiday type into a box.
  function RenderTypeChoices(container) {
    container.replaceChildren();
    Object.entries(listing.holidayTypeLabels).forEach(([holidayType, label]) => {
      const wrapper = CreateElement('label', 'check');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = holidayType;
      wrapper.append(checkbox, label);
      container.appendChild(wrapper);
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

  // I fetch the holidays and redraw the table, leaving whatever is being typed in the forms alone.
  async function LoadHolidays() {
    const result = await Surge.GetJson('/api/holidays');
    if (result.status === 403) {
      window.location.replace('/no-access');
      return;
    }
    if (result.status !== 200) {
      Surge.ShowText(pageError, "We couldn't load the holidays. Please refresh the page.");
      return;
    }
    const isFirstLoad = listing === null;
    listing = result.data;
    if (isFirstLoad) {
      RenderTypeChoices(document.getElementById('blocking-choices'));
      RenderTypeChoices(document.getElementById('holiday-choices'));
      TickTypes(document.getElementById('blocking-choices'), listing.blockingTypes);
      TickTypes(document.getElementById('holiday-choices'), ['PUBLIC']);
      dateInput.min = listing.todayDate;
    }
    RenderYearChoices();
    RenderRows();
  }

  // I offer every year that has a holiday, starting on the current one.
  function RenderYearChoices() {
    const currentYear = listing.todayDate.slice(0, 4);
    const years = Array.from(new Set(listing.holidays.map((holiday) => holiday.holidayDate.slice(0, 4)).concat(currentYear))).sort();
    const chosenYear = yearSelect.value || currentYear;
    yearSelect.replaceChildren(...years.map((year) => new Option(year, year)));
    yearSelect.value = years.includes(chosenYear) ? chosenYear : currentYear;
  }

  // I draw the chosen year. Past rows say so in words and have no buttons.
  function RenderRows() {
    const rows = document.getElementById('holiday-rows');
    rows.replaceChildren();
    listing.holidays.filter((holiday) => holiday.holidayDate.startsWith(yearSelect.value)).forEach((holiday) => {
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
        deleteButton.addEventListener('click', () => ConfirmThenDelete(holiday, deleteButton));
        actionCell.append(editButton, ' ', deleteButton);
      } else {
        actionCell.textContent = 'Past';
      }
      row.appendChild(actionCell);
      rows.appendChild(row);
    });
  }

  // I clear the messages under the form's boxes.
  function HideFieldErrors() {
    FieldNames.forEach((fieldName) => Surge.HideText(document.getElementById(fieldName + '-error')));
  }

  // I put a holiday into the form so it can be changed.
  function StartEditing(holiday) {
    editedHolidayId = holiday.id;
    HideFieldErrors();
    dateInput.value = holiday.holidayDate;
    nameInput.value = holiday.name;
    TickTypes(document.getElementById('holiday-choices'), holiday.holidayTypes);
    document.getElementById('holiday-form-title').textContent = 'Edit ' + holiday.name;
    saveButton.textContent = 'Save changes';
    cancelButton.hidden = false;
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

  // I send a new or changed holiday and show any problems next to the boxes.
  async function SubmitHoliday(event) {
    event.preventDefault();
    HideFieldErrors();
    Surge.HideText(pageError);
    pageStatus.textContent = '';
    await Surge.RunWithButtonDisabled(saveButton, async () => {
      const payload = { holidayDate: dateInput.value, name: nameInput.value, holidayTypes: ReadTickedTypes(document.getElementById('holiday-choices')) };
      const result = editedHolidayId === null
        ? await Surge.PostJson('/api/holidays', payload)
        : await Surge.SendJson('PATCH', '/api/holidays/' + editedHolidayId, payload);
      if (result.status === 200 || result.status === 201) {
        yearSelect.value = payload.holidayDate.slice(0, 4);
        StopEditing();
        pageStatus.textContent = 'Holiday saved.';
        await LoadHolidays();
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

  // I ask for a second click before deleting, without a pop-up.
  async function ConfirmThenDelete(holiday, button) {
    if (button.dataset.confirming !== 'yes') {
      button.dataset.confirming = 'yes';
      button.textContent = 'Confirm delete';
      button.setAttribute('aria-label', 'Confirm delete of ' + holiday.name + ' on ' + holiday.holidayDate);
      return;
    }
    await Surge.RunWithButtonDisabled(button, async () => {
      const result = await Surge.SendJson('DELETE', '/api/holidays/' + holiday.id);
      if (result.status !== 200) {
        Surge.ShowText(pageError, (result.data && result.data.error) || 'Something went wrong. Please try again.');
        return;
      }
      if (editedHolidayId === holiday.id) StopEditing();
      pageStatus.textContent = 'Holiday deleted.';
      await LoadHolidays();
    });
  }

  // I save the blocking types, then redraw so the "Blocks interviews" column is right.
  async function SubmitBlockingTypes(event) {
    event.preventDefault();
    const blockingError = document.getElementById('blocking-error');
    Surge.HideText(blockingError);
    pageStatus.textContent = '';
    await Surge.RunWithButtonDisabled(document.getElementById('blocking-button'), async () => {
      const holidayTypes = ReadTickedTypes(document.getElementById('blocking-choices'));
      const result = await Surge.PostJson('/api/holidays/blocking-types', { holidayTypes });
      if (result.status !== 200) {
        Surge.ShowText(blockingError, (result.data && result.data.error) || 'Something went wrong. Please try again.');
        return;
      }
      pageStatus.textContent = 'Blocking types saved.';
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

  // I report a lost connection in words instead of failing silently.
  function ReportConnectionProblem() {
    Surge.ShowText(pageError, "We couldn't reach the server. Please check your connection and try again.");
  }

  holidayForm.addEventListener('submit', (event) => SubmitHoliday(event).catch(ReportConnectionProblem));
  blockingForm.addEventListener('submit', (event) => SubmitBlockingTypes(event).catch(ReportConnectionProblem));
  cancelButton.addEventListener('click', StopEditing);
  yearSelect.addEventListener('change', RenderRows);
  document.getElementById('signout').addEventListener('click', SignOut);
  LoadHolidays().catch(ReportConnectionProblem);
})();
