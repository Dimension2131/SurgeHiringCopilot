'use strict';

// I run the My availability page, where a staff member adds and removes their own busy time. The server sends the
// days and start times that are allowed, so the drop-downs only ever offer choices it will accept.
(function SetUpAvailabilityPage() {
  const pageError = document.getElementById('page-error');
  const profileNotice = document.getElementById('profile-notice');
  const availabilityForm = document.getElementById('availability-form');
  const dateSelect = document.getElementById('busyDate');
  const startSelect = document.getElementById('startTime');
  const lengthSelect = document.getElementById('lengthHours');
  const addButton = document.getElementById('add-button');
  const emptyMessage = document.getElementById('busy-empty');
  const tableWrap = document.getElementById('busy-table');
  const rowsBody = document.getElementById('busy-rows');
  const FieldNames = ['busyDate', 'startTime', 'lengthHours'];
  const ShortestLengthHours = 1;

  let listing = null;

  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I build elements with textContent, so typed text is never run as code.
  function CreateElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  // I write a "YYYY-MM-DD" date the way people read it, such as "Mon, 11 Jan 2027". UTC keeps the browser's time zone out of it.
  function FormatDateLabel(isoDate) {
    return new Date(isoDate + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }

  // I write a length as "1 hour" or "3 hours".
  function FormatLengthLabel(lengthHours) {
    return lengthHours + (lengthHours === ShortestLengthHours ? ' hour' : ' hours');
  }

  // I clear the red text under each field.
  function HideFieldErrors() {
    FieldNames.forEach((fieldName) => Surge.HideText(document.getElementById(fieldName + '-error')));
  }

  // I fill a drop-down with options and keep the earlier choice when it is still on offer.
  function FillSelect(select, options) {
    const previousValue = select.value;
    select.replaceChildren(...options.map((option) => {
      const element = CreateElement('option', '', option.label);
      element.value = option.value;
      return element;
    }));
    if (options.some((option) => option.value === previousValue)) select.value = previousValue;
  }

  // I offer only the lengths that still end by the end of the working day for the chosen start time.
  function FillLengthChoices() {
    const chosenStart = listing.startOptions.find((option) => option.startTime === startSelect.value);
    const longestLengthHours = chosenStart ? chosenStart.maxLengthHours : ShortestLengthHours;
    const lengths = [];
    for (let lengthHours = ShortestLengthHours; lengthHours <= longestLengthHours; lengthHours += 1) {
      lengths.push({ value: String(lengthHours), label: FormatLengthLabel(lengthHours) });
    }
    FillSelect(lengthSelect, lengths);
  }

  // I fill the three drop-downs of the form from what the server allows.
  function FillFormChoices() {
    FillSelect(dateSelect, listing.selectableDates.map((isoDate) => ({ value: isoDate, label: FormatDateLabel(isoDate) })));
    FillSelect(startSelect, listing.startOptions.map((option) => ({ value: option.startTime, label: option.startTime })));
    FillLengthChoices();
  }

  // I remove a busy time at once and offer Undo; the delete is only sent when the Undo time is up.
  function DeleteWithUndo(block, row) {
    row.hidden = true;
    Surge.ShowUndoNotice('Removed busy time on ' + FormatDateLabel(block.busyDate) + ' at ' + block.startTime + '.', {
      onUndo: () => { row.hidden = false; },
      onCommit: async (options) => {
        try {
          const result = await Surge.SendJson('DELETE', '/api/availability/' + encodeURIComponent(block.busyDate) + '/' + encodeURIComponent(block.startTime), {}, options);
          if (result.status !== 200) {
            row.hidden = false;
            Surge.ShowText(pageError, (result.data && result.data.error) || 'Something went wrong. Please try again.');
            return;
          }
          await LoadAvailability();
        } catch (error) {
          row.hidden = false;
          ReportConnectionProblem(error);
        }
      },
    });
  }

  // I draw one row of the busy-time table.
  function BuildRow(block) {
    const row = CreateElement('tr');
    row.appendChild(CreateElement('td', '', FormatDateLabel(block.busyDate)));
    row.appendChild(CreateElement('td', '', block.startTime + ' to ' + block.endTime));
    row.appendChild(CreateElement('td', '', FormatLengthLabel(block.lengthHours)));
    const actionCell = CreateElement('td');
    const deleteButton = CreateElement('button', 'ghost small danger', 'Delete');
    deleteButton.type = 'button';
    deleteButton.setAttribute('aria-label', 'Delete busy time on ' + FormatDateLabel(block.busyDate) + ' at ' + block.startTime);
    deleteButton.addEventListener('click', () => DeleteWithUndo(block, row));
    actionCell.appendChild(deleteButton);
    row.appendChild(actionCell);
    return row;
  }

  // I draw the page from the latest answer: the notice or the form, and the table or the calm empty sentence.
  function Render() {
    if (listing.canAddBusyTime) {
      profileNotice.hidden = true;
      availabilityForm.hidden = false;
      FillFormChoices();
    } else {
      Surge.ShowText(profileNotice, listing.notice);
      availabilityForm.hidden = true;
    }
    const hasBlocks = listing.blocks.length > 0;
    emptyMessage.hidden = hasBlocks;
    tableWrap.hidden = !hasBlocks;
    rowsBody.replaceChildren(...listing.blocks.map(BuildRow));
  }

  // I load the person's busy time and choices from the server.
  async function LoadAvailability() {
    const result = await Surge.GetJson('/api/availability');
    if (result.status === 403) {
      window.location.replace('/no-access');
      return;
    }
    if (result.status !== 200) {
      Surge.ShowText(pageError, "We couldn't load your availability. Please refresh the page.");
      return;
    }
    listing = result.data;
    Render();
  }

  // I send the new block and show either the refusal or the updated list.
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

  // I report a lost connection in words instead of failing silently.
  function ReportConnectionProblem() {
    Surge.ShowText(pageError, "We couldn't reach the server. Please check your connection and try again.");
  }

  availabilityForm.addEventListener('submit', (event) => SubmitBusyTime(event).catch(ReportConnectionProblem));
  startSelect.addEventListener('change', FillLengthChoices);
  document.getElementById('signout').addEventListener('click', SignOut);
  LoadAvailability().catch(ReportConnectionProblem);
})();
