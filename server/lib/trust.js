// trust-tracepoint.cmd: makes this Windows user trust the server's own certificate authority (install.sh, HTTPS).
// Current user only (certutil -user), so no admin rights; Windows asks once to confirm. Chrome and Edge use this store.

/** @param {string} caPem  the CA certificate (PEM) */
export function trustScript(caPem) {
  const lines = caPem.trim().split(/\r?\n/).map((l) => `echo ${l.trim()}`);
  return [
    '@echo off',
    'rem tracepoint: trust this server\'s certificate on this computer (current Windows user, no admin rights).',
    'set "F=%TEMP%\\tracepoint-ca.crt"',
    '> "%F%" (',
    ...lines,
    ')',
    'certutil -user -addstore Root "%F%"',
    'set "RC=%ERRORLEVEL%"',
    'del "%F%" >nul 2>&1',
    'echo.',
    'if "%RC%"=="0" (echo Hotovo / Done: zatvorte a znova otvorte prehliadac / restart the browser.) else (echo Nepodarilo sa / Failed: %RC%)',
    'pause',
    '',
  ].join('\r\n');
}
