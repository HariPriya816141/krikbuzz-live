export function createGracefulShutdown({ server, stopSimulator, closeWebSockets, disconnectDatabase }) {
  let shutdownPromise;
  return function shutdown() {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      const httpClosed = server.listening
        ? new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
        : Promise.resolve();
      await stopSimulator?.();
      await closeWebSockets?.();
      await disconnectDatabase?.();
      await httpClosed;
    })();
    return shutdownPromise;
  };
}
