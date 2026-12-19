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

// I build the screening list for HR from stored, already-anonymised assessments. Candidate identity stays out of
// every list; it leaves only through RevealCandidateContact, which writes an audit row first. I leave scoring and
// ranking to RankApplications so there is only one place that decides order.
function CreateScreeningService({ applicationStore, vacancyStore, emailService, emailMode, onAssessmentQueueWake, getAiDiagnostics }) {
  // A test send is offered only in Ethereal mode, which captures mail and never delivers it.
  const canSendTestEmail = Boolean(emailService) && emailMode === 'ethereal';

  // I expose aggregate queue information only; no candidate identity, CV text or provider payload leaves the store.
  function GetAssessmentQueueStatus() {
    if (!applicationStore || typeof applicationStore.GetAssessmentQueueStats !== 'function') {
      return Refuse(503, 'Assessment queue status is unavailable.');
    }
    return { ok: true, status: 200, queue: applicationStore.GetAssessmentQueueStats() };
  }

  // I return AI health for HR: queue worker state, jobs waiting for a retry, and per-model counters. It holds
  // counts, codes and timings only, never CV text, candidate details, prompts or keys.
  function GetAiDiagnostics() {
    if (typeof getAiDiagnostics !== 'function') return Refuse(503, 'AI diagnostics are unavailable.');
    return { ok: true, status: 200, diagnostics: getAiDiagnostics() };
  }

  // I retry only jobs that the store has verified still have retained CV text. The normal worker then handles them.
  function RetryFailedAssessments() {
    if (!applicationStore || typeof applicationStore.RetryFailedAssessments !== 'function') {
      return Refuse(503, 'Failed assessment recovery is unavailable.');
    }
    const result = applicationStore.RetryFailedAssessments();
    const requeued = Number(result && result.requeued) || 0;
    if (requeued > 0 && typeof onAssessmentQueueWake === 'function') onAssessmentQueueWake();
    return { ok: true, status: 200, requeued, queue: applicationStore.GetAssessmentQueueStats() };
  }

  // I use one response shape for the expected failures.
  function Refuse(status, error) {
    return { ok: false, status, error };
  }

  // I make the neutral label that stands in for a name until the application is shortlisted.
  function MakeAnonymousLabel(applicationId) {
    return AnonymousLabelPrefix + applicationId;
  }

  // I keep only the four anonymised profile sections, so nothing else stored with a profile can leak out.
  function PickProfileSections(profile) {
    const source = profile && typeof profile === 'object' ? profile : {};
    const picked = {};
    for (const sectionName of ProfileSectionNames) {
      picked[sectionName] = Array.isArray(source[sectionName]) ? source[sectionName] : [];
    }
    return picked;
  }

  // I attach each skill's category and weight from the vacancy rubric, and I show the agreed wording when no evidence was found.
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

  // I list the open vacancies HR can screen. The vacancy store's published list only holds VACANCY_OPEN requisitions.
  function ListOpenVacanciesForScreening() {
    const vacancies = vacancyStore.ListPublished().map((vacancy) => ({
      id: vacancy.id,
      jobTitle: vacancy.jobTitle,
      seniority: vacancy.seniority,
      positions: vacancy.positions,
    }));
    return { ok: true, status: 200, vacancies };
  }

  // I return one vacancy's applications in rank order, each with its evidence, and put CVs that need a person in their own unranked group.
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
      // The specific reason saved when the CV was set aside; the old constant only covers rows saved before reasons existed.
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

  // I shortlist one scored application on an open vacancy. Doing it again is harmless: I report it as already
  // shortlisted and change nothing, so the first person's name and time stay on the record.
  function ShortlistApplication(applicationId, actorId) {
    const application = applicationStore.FindApplicationForScreening(applicationId);
    if (!application) return Refuse(404, ApplicationNotFoundMessage);
    if (!vacancyStore.FindPublicVacancy(application.vacancyId)) return Refuse(404, NotAvailableMessage);
    if (application.status === ApplicationStatuses.SHORTLISTED) return { ok: true, status: 200, alreadyShortlisted: true };
    if (application.assessmentStatus !== ScoredStatus) return Refuse(409, NotScoredMessage);
    if (application.status !== ApplicationStatuses.RECEIVED) return Refuse(409, AlreadyMovedOnMessage);

    if (applicationStore.MarkShortlisted(applicationId, actorId)) return { ok: true, status: 200, alreadyShortlisted: false };
    // I lost a race with another click. If that click shortlisted it, the answer is still success.
    const latest = applicationStore.FindApplicationForScreening(applicationId);
    if (latest && latest.status === ApplicationStatuses.SHORTLISTED) return { ok: true, status: 200, alreadyShortlisted: true };
    return Refuse(409, AlreadyMovedOnMessage);
  }

  // I show a shortlisted candidate's name and email to HR, but only after HR picked a valid reason and I wrote the
  // audit row. A candidate who is not shortlisted is refused before the audit row, so the audit only ever holds real reveals.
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

  // I send a fixed test message to a shortlisted candidate's address, and audit it because it uses their identity.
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
