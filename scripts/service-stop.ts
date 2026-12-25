// Loaded into every process that run-services starts. Windows cannot deliver SIGTERM, so the request to finish arrives as a message.
let asked = false;
function finish(): void {
  if (asked) return;
  asked = true;
  // A process that has not installed its own ending yet has nothing to finish.
  if (!process.emit('SIGTERM', 'SIGTERM')) process.exit(0);
}
process.on('message', (message) => { if (message === 'stop') finish(); });
process.on('disconnect', finish);
process.channel?.unref();
