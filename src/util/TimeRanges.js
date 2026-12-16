'use strict';

// I keep the small clock-time sums that more than one file needs, so each rule about overlapping times is written once.
const MinutesInHour = 60;
const TimePartLength = 2;

// I turn "14:30" into minutes after midnight.
function ConvertTimeToMinutes(timeText) {
  const [hours, minutes] = timeText.split(':').map(Number);
  return hours * MinutesInHour + minutes;
}

// I turn minutes after midnight back into "14:30".
function FormatMinutesAsTime(totalMinutes) {
  const hours = Math.floor(totalMinutes / MinutesInHour);
  const minutes = totalMinutes % MinutesInHour;
  return String(hours).padStart(TimePartLength, '0') + ':' + String(minutes).padStart(TimePartLength, '0');
}

// I say whether two stretches of one day overlap. One ending exactly when the other starts is fine.
// Each stretch is { startTime: "10:00", durationMinutes: 60 }.
function DoTimeRangesOverlap(first, second) {
  const firstStart = ConvertTimeToMinutes(first.startTime);
  const secondStart = ConvertTimeToMinutes(second.startTime);
  return firstStart < secondStart + second.durationMinutes && secondStart < firstStart + first.durationMinutes;
}

module.exports = { MinutesInHour, ConvertTimeToMinutes, FormatMinutesAsTime, DoTimeRangesOverlap };
