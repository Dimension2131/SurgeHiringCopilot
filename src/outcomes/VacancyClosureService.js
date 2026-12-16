'use strict';

// I close a vacancy when its last position is filled, and I tidy up after a withdrawn requisition. A position counts
// as filled only when HR has sent the hire message, because until then the hiring manager can still withdraw the
// decision. When a vacancy closes for either reason I cancel its live interview bookings and queue one closing message
// for every candidate still in the process (HR sends them through the usual outcome page, Phase 13b).
const { VacancyClosure } = require('../config/HiringDecisionRules');
const { OutcomeKinds } = require('../config/OutcomeMessageRules');

function CreateVacancyClosureService({ decisionStore, requestStore, bookingStore, outcomeStore, logger, onOutcomeQueued = () => {}, rejectionSender = { SendHeldRejections() {} },
  calendarService = { AnnounceVacancyClosure() {} } }) {
  // I close the vacancy if the sent hires now equal its positions. I must be called inside the unit that sends the hire
  // message, so the send, the closing, the cancelled bookings and the queued messages are saved together or not at all.
  // I tell the caller how many messages I queued, so it can wake the draft worker once the unit has committed.
  function CloseVacancyIfFilled(requestId, positions, actorId) {
    if (decisionStore.CountReleasedHires(requestId) < positions) return { ok: true, status: 200, isClosed: false, queuedMessages: 0 };
    const closed = requestStore.MarkFilledInsideUnit({ id: requestId, actorId, comment: VacancyClosure.COMMENT, eventType: VacancyClosure.EVENT_TYPE });
    if (!closed.ok) return { ok: true, status: 200, isClosed: false, queuedMessages: 0 };
    // Live interviews on a closed vacancy would keep interviewers' time held and keep dates in front of candidates.
    calendarService.AnnounceVacancyClosure(requestId);
    const cancelledBookings = bookingStore.CancelActiveBookingsForRequest(requestId);
    // Held rejections go first, with the rejection wording; the closing message is for everyone else.
    rejectionSender.SendHeldRejections(requestId);
    const queuedMessages = outcomeStore.QueueClosureMessages(requestId, OutcomeKinds.NOT_SELECTED_FILLED);
    logger.LogInfo('Vacancy ' + requestId + ' is filled and closed; ' + cancelledBookings + ' booking(s) cancelled, ' + queuedMessages + ' message(s) queued.');
    return { ok: true, status: 200, isClosed: true, cancelledBookings, queuedMessages };
  }

  // I am the onWithdrawn hook: the requisition is already withdrawn, so I cancel its live bookings and queue a message
  // for every candidate still in the process, in one unit. I never throw, because the Project Leader's withdrawal has
  // already been saved; if I fail, the start-up check in the outcome store covers the same candidates next time.
  function HandleWithdrawnVacancy(requestId) {
    try {
      const result = outcomeStore.RunAsOneUnit(() => {
        calendarService.AnnounceVacancyClosure(requestId);
        const cancelledBookings = bookingStore.CancelActiveBookingsForRequest(requestId);
        rejectionSender.SendHeldRejections(requestId);
        const queuedMessages = outcomeStore.QueueClosureMessages(requestId, OutcomeKinds.VACANCY_WITHDRAWN);
        return { ok: true, cancelledBookings, queuedMessages };
      });
      if (result.queuedMessages > 0) onOutcomeQueued();
      logger.LogInfo('Requisition ' + requestId + ' was withdrawn; ' + result.cancelledBookings + ' booking(s) cancelled, ' + result.queuedMessages + ' message(s) queued.');
      return { ok: true, status: 200, queuedMessages: result.queuedMessages };
    } catch (error) {
      logger.LogError('Requisition ' + requestId + ' was withdrawn but its candidates could not be queued yet: ' + error.message);
      return { ok: false, status: 500, error: 'The withdrawal was saved, but the candidate messages could not be queued.' };
    }
  }

  return { CloseVacancyIfFilled, HandleWithdrawnVacancy };
}

module.exports = { CreateVacancyClosureService };
