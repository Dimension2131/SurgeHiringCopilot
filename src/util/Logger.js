'use strict';

function WriteLogLine(level, message) {
  const line = new Date().toISOString() + ' ' + level + ' ' + message;
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

function LogInfo(message) {
  WriteLogLine('INFO', message);
}

function LogWarn(message) {
  WriteLogLine('WARN', message);
}

function LogError(message) {
  WriteLogLine('ERROR', message);
}

module.exports = { LogInfo, LogWarn, LogError };
