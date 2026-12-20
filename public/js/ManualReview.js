'use strict';

window.SurgeManualReview = (function CreateManualReview() {
  const Make = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const Option = (select, value, label) => { const option = Make('option', label); option.value = value; select.appendChild(option); };
  const Field = (label, control) => { const wrap = Make('label', label, 'manual-field'); wrap.appendChild(control); return wrap; };

  async function Open(applicationId, panel, onDone) {
    const base = '/api/screening/applications/' + encodeURIComponent(applicationId);
    const message = Make('p', 'Loading…', 'hint');
    message.setAttribute('role', 'status');
    panel.replaceChildren(message);
    const result = await window.Surge.GetJson(base + '/manual-review');
    if (result.status !== 200 || !result.data) { message.textContent = (result.data && result.data.error) || 'The review could not be loaded.'; return; }
    const data = result.data;
    message.textContent = 'Opening the CV can show the candidate’s name and contact details. Every view is recorded. Leave names out of your evidence.';
    const flags = Make('ul', '', 'manual-flags');
    data.flags.forEach((flag) => flags.appendChild(Make('li', flag.detail + (flag.page ? ' (page ' + flag.page + ')' : ''))));
    panel.appendChild(flags);

    const viewer = Make('div', '', 'manual-viewer');
    if (data.canView) {
      const why = Make('select');
      Object.entries(data.viewReasons).forEach(([code, label]) => Option(why, code, label));
      const open = Make('button', 'Open CV', 'ghost small');
      open.type = 'button';
      open.addEventListener('click', async () => {
        open.disabled = true;
        const view = await window.Surge.PostJson(base + '/cv-view', { reasonCode: why.value });
        open.disabled = false;
        if (view.status !== 200 || !view.data) { viewer.replaceChildren(Make('p', (view.data && view.data.error) || 'The CV could not be opened.', 'error')); return; }
        viewer.replaceChildren();
        if (view.data.notice) viewer.appendChild(Make('p', view.data.notice, 'hint'));
        for (let page = 1; page <= view.data.pageCount; page += 1) {
          const image = Make('img');
          image.alt = 'CV page ' + page;
          image.loading = 'lazy';
          image.src = base + '/cv-page/' + page + '?reason=' + encodeURIComponent(why.value);
          viewer.appendChild(image);
        }
        const text = Make('details');
        text.open = !view.data.pageCount;
        text.append(Make('summary', 'Extracted text (may include hidden content)'), Make('pre', view.data.text || 'No text was extracted.'));
        viewer.appendChild(text);
      });
      // The reason and the Open button share one row; the CV viewer opens under them.
      const top = Make('div', '', 'manual-top');
      top.append(Field('Why are you opening it?', why), open);
      panel.append(top, viewer);
    } else panel.appendChild(Make('p', 'This file did not pass the virus check and cannot be opened here.', 'error'));

    const saved = new Map(data.judgements.map((item) => [item.skillName, item]));
    const rows = data.skills.map((skill) => {
      const before = saved.get(skill.name) || {};
      const group = Make('fieldset', '', 'manual-skill');
      group.appendChild(Make('legend', skill.name + (skill.category === 'MUST_HAVE' ? ' (must have)' : '')));
      const judgement = Make('select');
      [['', 'Not judged yet'], ['MET', 'Met'], ['PARTIAL', 'Partly met'], ['NOT_FOUND', 'Not found']].forEach(([value, label]) => Option(judgement, value, label));
      judgement.value = before.judgement || '';
      const page = Make('input'); page.type = 'number'; page.min = '1'; page.value = before.page || '';
      const evidence = Make('textarea'); evidence.rows = 2; evidence.maxLength = 300; evidence.value = before.evidence || '';
      const justification = Make('textarea'); justification.rows = 2; justification.maxLength = 200; justification.value = before.justification || '';
      group.append(Field('Judgement', judgement), Field('Page', page), Field('Evidence from the CV', evidence), Field('Why', justification));
      panel.appendChild(group);
      return { skill, judgement, page, evidence, justification };
    });

    const outcome = Make('p', '', 'hint');
    outcome.setAttribute('role', 'status');
    const Save = async (complete) => {
      const judgements = rows.filter((row) => row.judgement.value).map((row) => ({
        skillName: row.skill.name, judgement: row.judgement.value, page: row.page.value ? Number(row.page.value) : null,
        evidence: row.evidence.value, justification: row.justification.value,
      }));
      const reply = await window.Surge.PostJson(base + '/manual-review', { complete, judgements });
      outcome.textContent = reply.status === 200 ? (complete ? 'Review completed.' : 'Draft saved.') : (reply.data && reply.data.error) || 'The review could not be saved.';
      if (reply.status === 200 && complete) onDone();
    };
    const buttons = Make('div', '', 'manual-buttons');
    [['Save draft', false], ['Complete and score', true]].forEach(([label, complete]) => {
      const button = Make('button', label, complete ? 'primary inline' : 'ghost small');
      button.type = 'button';
      button.addEventListener('click', () => Save(complete));
      buttons.appendChild(button);
    });
    panel.appendChild(buttons);
    panel.appendChild(outcome);
  }

  return { Open };
})();
