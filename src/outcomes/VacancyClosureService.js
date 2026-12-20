'use strict';

const { VacancyClosure } = require('../config/HiringDecisionRules');
const { OutcomeKinds } = require('../config/OutcomeMessageRules');

function CreateVacancyClosureService({ decisionStore, requestStore, bookingStore, outcomeStore, logger, onOutcomeQueued = () => {}, rejectionSender = { SendHeldRejections() {} },
  calendarService = { AnnounceVacancyClosure() {} } }) {
  function CloseVacancyIfFilled(requestId, positions, actorId) {
    if (decisionStore.CountReleasedHires(requestId) < positions) return { ok: true, status: 200, isClosed: false, queuedMessages: 0 };
    const closed = requestStore.MarkFilledInsideUnit({ id: requestId, actorId, comment: VacancyClosure.COMMENT, eventType: VacancyClosure.EVENT_TYPE });
    if (!closed.ok) return { ok: true, status: 200, isClosed: false, queuedMessages: 0 };
    calendarService.AnnounceVacancyClosure(requestId);
    const cancelledBookings = bookingStore.CancelActiveBookingsForRequest(requestId);
    rejectionSender.SendHeldRejections(requestId);
    const queuedMessages = outcomeStore.QueueClosureMessages(requestId, OutcomeKinds.NOT_SELECTED_FILLED);
    logger.LogInfo('Vacancy ' + requestId + ' is filled and closed; ' + cancelledBookings + ' booking(s) cancelled, ' + queuedMessages + ' message(s) queued.');
    return { ok: true, status: 200, isClosed: true, cancelledBookings, queuedMessages };
  }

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
