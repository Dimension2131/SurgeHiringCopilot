'use strict';

(function InitialiseFinalDecisionsPage() {
  const list = document.getElementById('decisions-list');
  const status = document.getElementById('decisions-status');
  const section = document.getElementById('decisions-section');
  const DecisionUrl = '/api/final-decisions/';
  const DecisionButtons = [{ decision: 'HIRE', label: 'Hire' }, { decision: 'NO_HIRE', label: 'No hire' }];

  function AddText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function AddCriterionLine(parent, criterion) {
    const scoreText = criterion.score === null ? 'not scored' : criterion.score + ' / 5';
    AddText(parent, 'p', criterion.name + ' (weight ' + criterion.weight + '): ' + scoreText + (criterion.note ? ' — ' + criterion.note : ''));
  }

  function AddMember(parent, member, isRevealed) {
    AddText(parent, 'h4', member.interviewerName);
    if (!isRevealed) {
      AddText(parent, 'p', member.isFullyScored ? 'Has scored' : 'Has not scored yet', 'hint');
      return;
    }
    member.criteria.forEach((criterion) => AddCriterionLine(parent, criterion));
  }

  function AddPanelAverages(parent, phase) {
    phase.criteria.forEach((criterion) => {
      const averageText = criterion.averageScore === null ? 'not scored' : criterion.averageScore + ' / 5';
      AddText(parent, 'p', criterion.name + ' (weight ' + criterion.weight + '), panel average: ' + averageText);
    });
  }

  function AddPhase(parent, phase) {
    const block = document.createElement('div');
    const isPanel = phase.panelSize > 1;
    AddText(block, 'h3', isPanel ? phase.phaseName + ' · panel of ' + phase.panelSize : phase.phaseName + ' · ' + phase.members[0].interviewerName);
    if (phase.criteriaNote) AddText(block, 'p', phase.criteriaNote, 'hint');
    if (phase.panelNote) AddText(block, 'p', phase.panelNote, 'hint');
    if (isPanel && phase.isRevealed) AddPanelAverages(block, phase);
    if (isPanel) phase.members.forEach((member) => AddMember(block, member, phase.isRevealed));
    else phase.members[0].criteria.forEach((criterion) => AddCriterionLine(block, criterion));
    const totalText = phase.weightedAverage === null ? 'Not fully scored yet' : 'Weighted average ' + phase.weightedAverage + ' / 5 (calculated)';
    AddText(block, 'p', totalText, 'hint');
    parent.appendChild(block);
  }

  async function SendDecision(applicationId, decision, note, button) {
    await Surge.RunWithButtonDisabled(button, async () => {
      const result = await Surge.PostJson(DecisionUrl + applicationId, { decision, note: note.value });
      await LoadList();
      if (result.status === 200) {
        if (window.SurgeProgressUI) window.SurgeProgressUI.RefreshAll();
        Surge.ShowSuccessNotice('Decision recorded.');
      }
      else status.textContent = (result.data && result.data.error) || 'I could not save that. Please try again.';
    });
  }

  function AddDecisionControls(parent, applicationId, sheet) {
    if (!sheet.canDecide) {
      AddText(parent, 'p', sheet.blockedReason, 'hint');
      return;
    }
    const note = document.createElement('input');
    note.type = 'text';
    note.maxLength = sheet.noteMaxCharacters;
    note.setAttribute('aria-label', 'Note (optional)');
    note.placeholder = 'Note (optional)';
    parent.appendChild(note);
    DecisionButtons.forEach((choice) => {
      const button = AddText(parent, 'button', choice.label);
      button.type = 'button';
      button.className = choice.decision === 'HIRE' ? 'primary inline' : 'ghost';
      let isArmed = false;
      button.addEventListener('click', () => {
        if (!isArmed) {
          isArmed = true;
          button.textContent = 'Click again to confirm: ' + choice.label;
          return;
        }
        SendDecision(applicationId, choice.decision, note, button);
      });
    });
  }

  function WithdrawWithUndo(application, row) {
    Surge.CollapseRow(row);
    Surge.ShowUndoNotice('Decision withdrawn for ' + application.label + '.', {
      onUndo: () => { Surge.RestoreRow(row); },
      onCommit: async (options) => {
        try {
          const result = await Surge.SendJson('POST', DecisionUrl + application.applicationId + '/withdraw', {}, options);
          if (result.status !== 200) {
            row.hidden = false;
            status.textContent = (result.data && result.data.error) || 'I could not withdraw that. Please try again.';
            return;
          }
          await LoadList();
        } catch (error) {
          row.hidden = false;
          status.textContent = 'I could not reach the server. Please try again.';
        }
      },
    });
  }

  function AddDecidedApplication(application) {
    const row = document.createElement('section');
    row.className = 'screening-row';
    const decisionLabel = application.decision === 'HIRE' ? 'Hire' : 'No hire';
    AddText(row, 'p', application.label + ' · ' + application.jobTitle + ' · ' + decisionLabel + ' (not sent to the candidate yet)');
    const button = AddText(row, 'button', 'Withdraw decision');
    button.type = 'button';
    button.className = 'ghost';
    button.addEventListener('click', () => WithdrawWithUndo(application, row));
    list.appendChild(row);
  }

  async function OpenApplication(application, body, button) {
    await Surge.RunWithButtonDisabled(button, async () => {
      const result = await Surge.GetJson(DecisionUrl + application.applicationId);
      body.replaceChildren();
      if (result.status !== 200 || !result.data) {
        AddText(body, 'p', (result.data && result.data.error) || 'I could not load the scores. Please try again.');
        return;
      }
      result.data.phases.forEach((phase) => AddPhase(body, phase));
      AddText(body, 'p', result.data.weightedAverageNote, 'hint');
      AddDecisionControls(body, application.applicationId, result.data);
    });
  }

  function AddApplication(application) {
    const row = document.createElement('section');
    row.className = 'screening-row';
    AddText(row, 'p', application.label + ' · ' + application.jobTitle);
    const body = document.createElement('div');
    const openButton = AddText(row, 'button', 'View scores');
    openButton.type = 'button';
    openButton.className = 'ghost';
    openButton.addEventListener('click', () => OpenApplication(application, body, openButton));
    row.appendChild(body);
    list.appendChild(row);
  }

  async function LoadList() {
    const result = await Surge.GetJson(DecisionUrl);
    list.replaceChildren();
    if (result.status !== 200 || !result.data) {
      Surge.ShowRetryableError(status, 'I could not load the list.', Surge.IsRetryableStatus(result.status) ? RetryLoadList : null);
      return;
    }
    result.data.applications.forEach(AddApplication);
    (result.data.decidedApplications || []).forEach(AddDecidedApplication);
    const hasAnything = result.data.applications.length > 0 || (result.data.decidedApplications || []).length > 0;
    status.textContent = hasAnything ? '' : 'No candidate is waiting for a final decision.';
  }

  async function RetryLoadList() {
    try {
      await LoadList();
    } catch (error) {
      Surge.ShowRetryableError(status, 'I could not reach the server.', RetryLoadList);
    }
  }

  async function Start() {
    const currentUser = await Surge.GetCurrentUser();
    if (currentUser.status !== 200 || !currentUser.data || !currentUser.data.user) return;
    const feedbackEnabled = Boolean(currentUser.data.user.abilities && currentUser.data.user.abilities.interviewFeedbackEnabled);
    if (!feedbackEnabled) {
      if (section) section.hidden = true;
      return;
    }
    if (section) section.hidden = false;
    await LoadList();
  }

  Start().catch(() => Surge.ShowRetryableError(status, 'I could not reach the server.', RetryLoadList));
})();
