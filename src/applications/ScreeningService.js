'use strict';

const { Brand } = require('../config/Brand');

const { RankApplications, IsCvAssessableCriterion } = require('./ApplicationScoring');
const { NoEvidenceMessage } = require('./ApplicationAssessment');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { IdentityRevealReasons, BuildIdentityRevealReasonText } = require('../config/IdentityRevealReasons');

const { FindPhoneNumberInCvText } = require('./CvPhoneNumber');

const TestEmailAuditReason = 'Sent a test email';
const AnonymousLabelPrefix = 'Application #';
const ManualReviewReason = 'A person needs to read this CV. It could not be safely read or anonymised, so it has no score.';
const ProfileSectionNames = Object.freeze(['qualifications', 'experience', 'skills', 'otherSkills']);
const NotAvailableMessage = 'That vacancy is not open for screening.';
const ApplicationNotFoundMessage = 'That application was not found.';
const NotScoredMessage = 'Only scored applications can be shortlisted.';
const NotShortlistedMessage = 'Contact details are only available once the application is shortlisted.';
const AlreadyMovedOnMessage = 'This application can no longer be shortlisted.';
const ScoredStatus = 'ASSESSED';

function CreateScreeningService({ applicationStore, vacancyStore, emailService, emailMode, onAssessmentQueueWake, getAiDiagnostics }) {
  const canSendTestEmail = Boolean(emailService) && emailMode === 'ethereal';

  function GetAssessmentQueueStatus() {
    if (!applicationStore || typeof applicationStore.GetAssessmentQueueStats !== 'function') {
      return Refuse(503, 'Assessment queue status is unavailable.');
    }
    return { ok: true, status: 200, queue: applicationStore.GetAssessmentQueueStats() };
  }

  function GetAiDiagnostics() {
    if (typeof getAiDiagnostics !== 'function') return Refuse(503, 'AI diagnostics are unavailable.');
    return { ok: true, status: 200, diagnostics: getAiDiagnostics() };
  }

  function RetryFailedAssessments() {
    if (!applicationStore || typeof applicationStore.RetryFailedAssessments !== 'function') {
      return Refuse(503, 'Failed assessment recovery is unavailable.');
    }
    const result = applicationStore.RetryFailedAssessments();
    const requeued = Number(result && result.requeued) || 0;
    if (requeued > 0 && typeof onAssessmentQueueWake === 'function') onAssessmentQueueWake();
    return { ok: true, status: 200, requeued, queue: applicationStore.GetAssessmentQueueStats() };
  }

  function Refuse(status, error) {
    return { ok: false, status, error };
  }

  function MakeAnonymousLabel(applicationId) {
    return AnonymousLabelPrefix + applicationId;
  }

  function PickProfileSections(profile) {
    const source = profile && typeof profile === 'object' ? profile : {};
    const picked = {};
    for (const sectionName of ProfileSectionNames) {
      picked[sectionName] = Array.isArray(source[sectionName]) ? source[sectionName] : [];
    }
    return picked;
  }

  function DescribeJudgements(judgements, rubric) {
    const criteriaByName = new Map();
    for (const criterion of rubric.filter(IsCvAssessableCriterion)) {
      criteriaByName.set(String(criterion.name || '').trim().toLowerCase(), criterion);
    }
    return (Array.isArray(judgements) ? judgements : []).map((judgement) => {
      const criterion = criteriaByName.get(String(judgement.skillName || '').trim().toLowerCase());
      const isNotFound = judgement.judgement === 'NOT_FOUND';
      return {
        skillName: judgement.skillName,
        category: criterion ? criterion.category : null,
        weight: criterion ? criterion.weight : null,
        judgement: judgement.judgement,
        evidenceQuote: isNotFound ? '' : judgement.evidenceQuote,
        explanation: isNotFound ? NoEvidenceMessage : '',
      };
    });
  }

  function ListOpenVacanciesForScreening() {
    const vacancies = vacancyStore.ListPublished().map((vacancy) => ({
      id: vacancy.id,
      jobTitle: vacancy.jobTitle,
      seniority: vacancy.seniority,
      positions: vacancy.positions,
    }));
    return { ok: true, status: 200, vacancies };
  }

  function ListRankedApplicationsForVacancy(vacancyId) {
    const vacancy = vacancyStore.FindPublicVacancy(vacancyId);
    if (!vacancy) return Refuse(404, NotAvailableMessage);

    const rubric = vacancyStore.ListRubric(vacancyId);
    const assessments = applicationStore.ListAssessmentsForVacancy(vacancyId);
    const rankedRows = RankApplications(assessments);
    const applicantsPerRank = new Map();
    for (const row of rankedRows) applicantsPerRank.set(row.rank, (applicantsPerRank.get(row.rank) || 0) + 1);

    const rankedApplications = rankedRows.map((row) => ({
      applicationId: row.applicationId,
      label: MakeAnonymousLabel(row.applicationId),
      rank: row.rank,
      stage: row.status,
      rejectionReason: row.rejectionReason || '',
      isRejectionHeld: Boolean(row.isRejectionHeld),
      scoredByPerson: Boolean(row.scoredByPerson),
      isShortlisted: row.status === ApplicationStatuses.SHORTLISTED,
      isTied: applicantsPerRank.get(row.rank) > 1,
      mustHaveCoverage: row.mustHaveCoverage,
      overallScore: row.overallScore,
      profile: PickProfileSections(row.profile),
      judgements: DescribeJudgements(row.judgements, rubric),
    }));

    const applicationsNeedingManualReview = applicationStore.ListManualReviewForVacancy(vacancyId).map((row) => ({
      applicationId: row.applicationId,
      label: MakeAnonymousLabel(row.applicationId),
      reason: row.reason || ManualReviewReason,
    }));

    return {
      ok: true,
      status: 200,
      vacancy: { id: vacancy.id, jobTitle: vacancy.jobTitle, seniority: vacancy.seniority, positions: vacancy.positions },
      rankedApplications,
      applicationsNeedingManualReview,
      unassessedApplicationCount: applicationStore.CountUnassessedForVacancy(vacancyId),
      revealReasons: IdentityRevealReasons,
      canSendTestEmail,
    };
  }

  function ShortlistApplication(applicationId, actorId) {
    const application = applicationStore.FindApplicationForScreening(applicationId);
    if (!application) return Refuse(404, ApplicationNotFoundMessage);
    if (!vacancyStore.FindPublicVacancy(application.vacancyId)) return Refuse(404, NotAvailableMessage);
    if (application.status === ApplicationStatuses.SHORTLISTED) return { ok: true, status: 200, alreadyShortlisted: true };
    if (application.assessmentStatus !== ScoredStatus) return Refuse(409, NotScoredMessage);
    if (application.status !== ApplicationStatuses.RECEIVED) return Refuse(409, AlreadyMovedOnMessage);

    if (applicationStore.MarkShortlisted(applicationId, actorId)) return { ok: true, status: 200, alreadyShortlisted: false };
    const latest = applicationStore.FindApplicationForScreening(applicationId);
    if (latest && latest.status === ApplicationStatuses.SHORTLISTED) return { ok: true, status: 200, alreadyShortlisted: true };
    return Refuse(409, AlreadyMovedOnMessage);
  }

  function RevealCandidateContact(applicationId, actorId, reasonCode, otherReasonText) {
    const application = applicationStore.FindApplicationForScreening(applicationId);
    if (!application) return Refuse(404, ApplicationNotFoundMessage);
    if (application.status !== ApplicationStatuses.SHORTLISTED) return Refuse(409, NotShortlistedMessage);
    const reason = BuildIdentityRevealReasonText(reasonCode, otherReasonText);
    if (!reason.ok) return Refuse(400, reason.error);

    applicationStore.RecordIdentityAccess(applicationId, actorId, reason.reasonText);
    const contact = applicationStore.FindCandidateContact(applicationId);
    if (!contact) return Refuse(404, ApplicationNotFoundMessage);
    const phoneFromCv = FindPhoneNumberInCvText(applicationStore.FindCvText(applicationId));
    if (phoneFromCv) contact.phoneFromCv = phoneFromCv;
    return { ok: true, status: 200, contact };
  }

  async function SendTestEmail(applicationId, actorId) {
    if (!canSendTestEmail) return Refuse(403, 'Test email is only available when EMAIL_MODE is ethereal.');
    const application = applicationStore.FindApplicationForScreening(applicationId);
    if (!application || !vacancyStore.FindPublicVacancy(application.vacancyId)) return Refuse(404, ApplicationNotFoundMessage);
    if (application.status !== ApplicationStatuses.SHORTLISTED) return Refuse(409, NotShortlistedMessage);
    const contact = applicationStore.FindCandidateContact(applicationId);
    if (!contact || !contact.email) return Refuse(409, 'This candidate has no email address on file.');
    applicationStore.RecordIdentityAccess(applicationId, actorId, TestEmailAuditReason);
    try {
      const sent = await emailService.Send({ to: contact.email, subject: 'Test message from ' + Brand.fullName,
        text: 'This is a test message about your application. No action is needed.' });
      return { ok: true, status: 200, previewUrl: sent.previewUrl };
    } catch (error) {
      return Refuse(502, 'The test email could not be sent.');
    }
  }

  return { GetAssessmentQueueStatus, GetAiDiagnostics, RetryFailedAssessments, ListOpenVacanciesForScreening, ListRankedApplicationsForVacancy, ShortlistApplication, RevealCandidateContact, SendTestEmail };
}

module.exports = { CreateScreeningService, AnonymousLabelPrefix };
