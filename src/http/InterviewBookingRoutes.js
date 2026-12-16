'use strict';

const express = require('express');
const { RequireSignedInApi, RequireVerifiedCandidate } = require('./AccessGuards');

// I expose interview booking: HR's suggestion, booking and cancel, and the interviewer's own list, accept and
// decline. I only check that someone is signed in and pass them to the service, which checks the role itself.
function CreateInterviewBookingRouter({ bookingService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I send a service result back as it is.
  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/bookable', (req, res) => SendResult(res, bookingService.ListBookablePhasesForHr(req.currentUser)));
  router.get('/bookings', (req, res) => SendResult(res, bookingService.ListBookingsForHr(req.currentUser)));
  router.post('/suggest', (req, res) => SendResult(res, bookingService.SuggestBooking(req.currentUser, req.body)));
  router.post('/book', (req, res) => SendResult(res, bookingService.BookInterview(req.currentUser, req.body)));
  // These two are HR's manual pick: the people HR may choose from, and the booking of the one chosen.
  router.post('/choices', (req, res) => SendResult(res, bookingService.ListChoices(req.currentUser, req.body)));
  router.post('/book-chosen', (req, res) => SendResult(res, bookingService.BookChosenInterviewer(req.currentUser, req.body)));
  // These two are HR's bulk planning: the proposed plan, and the booking of what HR confirmed.
  router.post('/plan', (req, res) => SendResult(res, bookingService.PlanBulkBookings(req.currentUser, req.body)));
  router.post('/book-plan', (req, res) => SendResult(res, bookingService.ConfirmBulkBookings(req.currentUser, req.body)));
  // These two change a live panel: fill an empty seat with a new person, or make the panel one seat smaller.
  router.post('/replace', (req, res) => SendResult(res, bookingService.ReplacePanelMember(req.currentUser, req.body)));
  router.post('/shrink', (req, res) => SendResult(res, bookingService.ShrinkPanel(req.currentUser, req.body)));
  router.post('/cancel/:id', (req, res) => SendResult(res, bookingService.CancelBooking(req.currentUser, Number(req.params.id))));
  // These two are for the signed-in candidate, who must have verified their email.
  router.get('/candidate', RequireVerifiedCandidate, (req, res) => SendResult(res, bookingService.ListInterviewsForCandidate(req.currentUser)));
  router.get('/mine', (req, res) => SendResult(res, bookingService.ListBookingsForInterviewer(req.currentUser)));
  router.post('/accept/:id', (req, res) => SendResult(res, bookingService.AcceptBooking(req.currentUser, Number(req.params.id))));
  router.post('/decline/:id', (req, res) =>
    SendResult(res, bookingService.DeclineBooking(req.currentUser, Number(req.params.id), (req.body || {}).reason)));

  return router;
}

module.exports = { CreateInterviewBookingRouter };
