// A promise nobody waited on that fails (a background fetch, a stray task) only means that one thing failed: log it
// and keep serving. Node's default stops the process, which cut off everyone's uploads and restarted conversions.
// An uncaught exception still stops it (state unknown); systemd starts it again.
export function guardProcess() {
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection (the server keeps running):', reason);
  });
}
