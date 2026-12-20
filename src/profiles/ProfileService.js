'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { InterviewingRoles } = require('../config/InterviewPermissions');
const { Roles, RoleLabels } = require('../config/Roles');
const {
  MaximumBioLength, LeaveWindowDays, PhonePattern, MinimumPhoneDigits, PhotoTypes, PhotoHeaderBytes, CanEditStaffProfile,
} = require('../config/ProfileRules');
const { FormatCompanyDate } = require('../holidays/HolidayService');
const { AddDaysToDate } = require('../interviews/InterviewerSuggestion');

function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function ReadProfileFields(body) {
  const fields = {};
  const phone = typeof body.phone === 'string' ? body.phone.trim() : null;
  const bio = typeof body.bio === 'string' ? body.bio.replace(/\r\n/g, '\n').trim() : null;

  if (phone === null || (phone !== '' && (!PhonePattern.test(phone) || phone.replace(/\D/g, '').length < MinimumPhoneDigits))) {
    fields.phone = 'Use 7 to 20 characters: at least 7 digits, with spaces or dashes, and + only at the start.';
  }
  if (bio === null || bio.length > MaximumBioLength) fields.bio = 'Keep the bio to ' + MaximumBioLength + ' characters or fewer.';

  return Object.keys(fields).length > 0 ? { fields } : { profile: { phone, bio } };
}

async function IdentifyPhotoType(filePath) {
  const handle = await fs.open(filePath, 'r');
  const header = Buffer.alloc(PhotoHeaderBytes);
  try {
    await handle.read(header, 0, header.length, 0);
  } finally {
    await handle.close();
  }
  return PhotoTypes.find((photoType) => photoType.signatures.every(
    (signature) => signature.bytes.every((value, index) => header[signature.offset + index] === value)
  )) || null;
}

function CreateProfileService({ profileStore, leaveStore, photoDirectory, logger, getCurrentTime = () => new Date() }) {
  function RefuseUnlessStaff(user) {
    return CanEditStaffProfile(user.role) ? null : Refuse(403, 'Only staff accounts can change these details.');
  }

  async function DeletePhotoFile(fileName) {
    if (!fileName) return;
    await fs.unlink(path.join(photoDirectory, path.basename(fileName))).catch((error) => {
      if (error.code !== 'ENOENT') logger.LogWarn('Could not delete an old profile photo: ' + error.message);
    });
  }

  function ListUpcomingLeaveDates(userId) {
    const today = FormatCompanyDate(getCurrentTime());
    const lastDate = AddDaysToDate(today, LeaveWindowDays);
    return leaveStore.ListLeaveDaysFrom(today)
      .filter((leave) => leave.userId === userId && leave.leaveDate <= lastDate)
      .map((leave) => leave.leaveDate);
  }

  function HasPhoto(user) {
    if (!CanEditStaffProfile(user.role)) return false;
    const profile = profileStore.FindProfileByUserId(user.id);
    return Boolean(profile && profile.photoPath);
  }

  function GetProfile(user) {
    const account = profileStore.FindAccountDetails(user.id);
    const profile = {
      name: account.displayName,
      username: account.username,
      email: account.email || '',
      roleLabel: RoleLabels[account.role],
      canEdit: CanEditStaffProfile(account.role),
    };
    if (profile.canEdit) {
      const saved = profileStore.FindProfileByUserId(user.id);
      profile.phone = saved ? saved.phone : '';
      profile.bio = saved ? saved.bio : '';
      profile.hasPhoto = Boolean(saved && saved.photoPath);
    }
    if (InterviewingRoles.includes(account.role)) {
      profile.interviewer = {
        jobRole: account.jobRole || '',
        seniority: account.seniority || '',
        leaveDates: ListUpcomingLeaveDates(user.id),
        leaveWindowDays: LeaveWindowDays,
      };
    }
    return { ok: true, profile };
  }

  function SaveDetails(user, body) {
    const refusal = RefuseUnlessStaff(user);
    if (refusal) return refusal;
    const read = ReadProfileFields(body || {});
    if (read.fields) return Refuse(400, 'Please check the highlighted fields.', read.fields);
    profileStore.SaveDetails(user.id, read.profile.phone, read.profile.bio);
    return { ok: true, profile: read.profile };
  }

  async function SavePhoto(user, file) {
    const refusal = RefuseUnlessStaff(user);
    let fileName = null;
    let isSaved = false;
    try {
      if (refusal) return refusal;
      if (!file) return Refuse(400, 'Choose a JPEG, PNG or WebP photo.');
      const photoType = await IdentifyPhotoType(file.path);
      if (!photoType) return Refuse(400, 'Choose a JPEG, PNG or WebP photo.');
      fileName = crypto.randomUUID() + photoType.extension;
      await fs.rename(file.path, path.join(photoDirectory, fileName));
      const previous = profileStore.ReplacePhoto(user.id, fileName);
      isSaved = true;
      await DeletePhotoFile(previous);
      return { ok: true };
    } finally {
      if (!isSaved) {
        if (file) await fs.unlink(file.path).catch(() => {});
        await DeletePhotoFile(fileName);
      }
    }
  }

  async function RemovePhoto(user) {
    const refusal = RefuseUnlessStaff(user);
    if (refusal) return refusal;
    if (HasPhoto(user)) await DeletePhotoFile(profileStore.ReplacePhoto(user.id, null));
    return { ok: true };
  }

  function FindPhoto(user) {
    if (!HasPhoto(user)) return Refuse(404, 'There is no photo.');
    const fileName = path.basename(profileStore.FindProfileByUserId(user.id).photoPath);
    const photoType = PhotoTypes.find((entry) => entry.extension === path.extname(fileName));
    if (!photoType) return Refuse(404, 'There is no photo.');
    return { ok: true, fileName, directory: photoDirectory, mimeType: photoType.mimeType };
  }

  return { HasPhoto, GetProfile, SaveDetails, SavePhoto, RemovePhoto, FindPhoto };
}

module.exports = { CreateProfileService };
