// Entry point of the compiled executable. The container image has no shell or
// curl, so `server healthcheck` lets Docker probe the running server.
import { PORT } from "./config";

if (process.argv.includes("healthcheck")) {
  const healthy = await fetch(`http://127.0.0.1:${PORT}/api/health`).then(
    (res) => res.ok,
    () => false,
  );
  process.exit(healthy ? 0 : 1);
}

// Loaded only now, so that a health check never opens the database
const { default: server } = await import("./index");
Bun.serve(server);

// As PID 1 in a container, the process gets no default signal handling
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => process.exit(0));
}
