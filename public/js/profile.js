'use strict';

// I run the profile page. Account details are read-only; staff can also change their photo, phone and bio.
// The password form has its own script (password-form.js).
(async function SetUpProfilePage() {
  const MaximumPhotoBytes = 2 * 1024 * 1024;
  const SeniorityLabels = { INTERN: 'Intern', JUNIOR: 'Junior', SENIOR: 'Senior', LEAD: 'Lead' };
  const NotSet = 'Not set';
  const Find = (id) => document.getElementById(id);
  let initials = '';

  // I write a YYYY-MM-DD date in words without letting the viewer's time zone move it.
  function FormatLeaveDate(date) {
    return new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }

  // I fill the read-only account details, and the job role, level and leave for an interviewer.
  function ShowDetails(profile) {
    Find('profile-name').textContent = profile.name;
    Find('profile-username').textContent = profile.username;
    Find('profile-email').textContent = profile.email || NotSet;
    Find('profile-role').textContent = profile.roleLabel;
    if (!profile.interviewer) return;
    const interviewer = profile.interviewer;
    document.querySelectorAll('.interviewer-only').forEach((element) => { element.hidden = false; });
    Find('profile-job-role').textContent = interviewer.jobRole || NotSet;
    Find('profile-level').textContent = SeniorityLabels[interviewer.seniority] || NotSet;
    interviewer.leaveDates.forEach((date) => {
      const item = document.createElement('li');
      item.textContent = FormatLeaveDate(date);
      Find('leave-list').appendChild(item);
    });
    if (!interviewer.leaveDates.length) Surge.ShowText(Find('leave-empty'), 'No leave in the next ' + interviewer.leaveWindowDays + ' days.');
  }

  // I show the current photo (or the initials) on this page and tell the avatar in the top bar.
  function ShowPhoto(hasPhoto) {
    const version = Date.now();
    const preview = Find('photo-preview');
    preview.textContent = initials;
    if (hasPhoto) {
      const image = document.createElement('img');
      image.className = 'avatar-photo';
      image.alt = '';
      image.addEventListener('error', () => image.remove());
      image.src = '/api/profile/photo?v=' + version;
      preview.appendChild(image);
    }
    Find('photo-remove').hidden = !hasPhoto;
    Find('photo-choose').textContent = hasPhoto ? 'Change photo' : 'Upload photo';
    document.dispatchEvent(new CustomEvent('surge:photo-changed', { detail: { hasPhoto, version } }));
  }

  // I show how much of the bio allowance is used.
  function UpdateBioCount() {
    Find('bio-count').textContent = Find('bio').value.length + ' of 300 characters';
  }

  // I show or clear the message under one field.
  function ShowFieldError(name, message) {
    Find(name).setAttribute('aria-invalid', String(Boolean(message)));
    if (message) Surge.ShowText(Find(name + '-error'), message);
    else Surge.HideText(Find(name + '-error'));
  }

  // I send the chosen photo straight away, after a size check that saves a pointless upload.
  async function UploadPhoto(file) {
    Surge.HideText(Find('photo-error'));
    if (file.size > MaximumPhotoBytes) {
      Surge.ShowText(Find('photo-error'), 'Your photo must be 2 MB or smaller.');
      return;
    }
    const body = new FormData();
    body.append('photo', file);
    Find('photo-status').textContent = 'Uploading…';
    try {
      const response = await fetch('/api/profile/photo', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'SurgeApp' }, body });
      if (response.status === 401) { Surge.GoToSignIn(); return; }
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        Find('photo-status').textContent = '';
        Surge.ShowText(Find('photo-error'), (data && data.error) || 'That did not work.');
        return;
      }
      ShowPhoto(true);
      Find('photo-status').textContent = 'Your photo has been saved.';
    } catch {
      Find('photo-status').textContent = '';
      Surge.ShowText(Find('photo-error'), 'That did not work. Check your connection and try again.');
    }
  }

  const result = await Surge.GetJson('/api/profile');
  if (result.status !== 200 || !result.data) {
    Surge.ShowText(Find('profile-error'), 'Your profile could not be loaded. Refresh the page to try again.');
    return;
  }
  const profile = result.data.profile;
  ShowDetails(profile);
  if (!profile.canEdit) return;
  // Only staff details come from the IT administrator; candidates typed their own when they signed up.
  Find('details-hint').hidden = false;

  const words = profile.name.trim().split(/\s+/);
  initials = (words[0].charAt(0) + (words.length > 1 ? words[words.length - 1].charAt(0) : '')).toUpperCase();
  Find('staff-profile').hidden = false;
  Find('phone').value = profile.phone;
  Find('bio').value = profile.bio;
  UpdateBioCount();
  ShowPhoto(profile.hasPhoto);

  Find('bio').addEventListener('input', UpdateBioCount);
  Find('photo-choose').addEventListener('click', () => Find('photo-file').click());
  Find('photo-file').addEventListener('change', () => {
    const file = Find('photo-file').files[0];
    if (!file) return;
    // I clear the picker afterwards, so choosing the same file again still counts as a change.
    Surge.RunWithButtonDisabled(Find('photo-choose'), () => UploadPhoto(file).finally(() => { Find('photo-file').value = ''; }));
  });
  Find('photo-remove').addEventListener('click', () => {
    Surge.RunWithButtonDisabled(Find('photo-remove'), async () => {
      Surge.HideText(Find('photo-error'));
      const removed = await Surge.SendJson('DELETE', '/api/profile/photo');
      if (removed.status !== 200) {
        Surge.ShowText(Find('photo-error'), (removed.data && removed.data.error) || 'That did not work.');
        return;
      }
      ShowPhoto(false);
      Find('photo-status').textContent = 'Your photo has been removed.';
      Find('photo-choose').focus();
    });
  });
  Find('profile-form').addEventListener('submit', (event) => {
    event.preventDefault();
    Surge.RunWithButtonDisabled(event.submitter, async () => {
      Surge.HideText(Find('profile-saved'));
      Surge.HideText(Find('profile-form-error'));
      const saved = await Surge.SendJson('PUT', '/api/profile', { phone: Find('phone').value, bio: Find('bio').value });
      const fields = (saved.data && saved.data.fields) || {};
      ShowFieldError('phone', fields.phone);
      ShowFieldError('bio', fields.bio);
      if (saved.status !== 200) {
        Surge.ShowText(Find('profile-form-error'), (saved.data && saved.data.error) || 'That did not work.');
        return;
      }
      Find('phone').value = saved.data.profile.phone;
      Find('bio').value = saved.data.profile.bio;
      UpdateBioCount();
      Surge.ShowText(Find('profile-saved'), 'Your details have been saved.');
    });
  });
})();
