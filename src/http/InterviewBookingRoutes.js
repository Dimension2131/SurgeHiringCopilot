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
  router.post('/cancel/:id', (req, res) => SendResult(res, bookingService.CancelBooking(req.currentUser, Number(req.params.id))));
  // These two are for the signed-in candidate, who must have verified their email.
  router.get('/candidate', RequireVerifiedCandidate, (req, res) => SendResult(res, bookingService.ListInterviewsForCandidate(req.currentUser)));
  router.post('/candidate/accept/:id', RequireVerifiedCandidate, (req, res) =>
    SendResult(res, bookingService.AcceptInterviewAsCandidate(req.currentUser, Number(req.params.id))));
  router.get('/mine', (req, res) => SendResult(res, bookingService.ListBookingsForInterviewer(req.currentUser)));
  router.post('/accept/:id', (req, res) => SendResult(res, bookingService.AcceptBooking(req.currentUser, Number(req.params.id))));
  router.post('/decline/:id', (req, res) =>
    SendResult(res, bookingService.DeclineBooking(req.currentUser, Number(req.params.id), (req.body || {}).reason)));

  return router;
}

module.exports = { CreateInterviewBookingRouter };
