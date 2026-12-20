'use strict';

const MinutesInHour = 60;
const TimePartLength = 2;

function ConvertTimeToMinutes(timeText) {
  const [hours, minutes] = timeText.split(':').map(Number);
  return hours * MinutesInHour + minutes;
}

function FormatMinutesAsTime(totalMinutes) {
  const hours = Math.floor(totalMinutes / MinutesInHour);
  const minutes = totalMinutes % MinutesInHour;
  return String(hours).padStart(TimePartLength, '0') + ':' + String(minutes).padStart(TimePartLength, '0');
}

function DoTimeRangesOverlap(first, second) {
  const firstStart = ConvertTimeToMinutes(first.startTime);
  const secondStart = ConvertTimeToMinutes(second.startTime);
  return firstStart < secondStart + second.durationMinutes && secondStart < firstStart + first.durationMinutes;
}

module.exports = { MinutesInHour, ConvertTimeToMinutes, FormatMinutesAsTime, DoTimeRangesOverlap };
