'use strict';

// Prints one line to the console with the time and a level (INFO, WARN or ERROR) in front, so I can
// see what the app is doing while it runs. Everything else in this file goes through here.
// I never pass passwords, hashes, cookies or request bodies into the logger.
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

// Logs normal events, like "someone signed in" or "the server started".
function LogInfo(message) {
  WriteLogLine('INFO', message);
}

// Logs things worth noticing but not broken, like a failed sign-in or running with the demo password.
function LogWarn(message) {
  WriteLogLine('WARN', message);
}

// Logs real problems, like an unexpected crash while handling a request.
function LogError(message) {
  WriteLogLine('ERROR', message);
}

module.exports = { LogInfo, LogWarn, LogError };
