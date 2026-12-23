## Commands

```bash
bun install              # Install dependencies
bun run dev              # Start dev server with hot reload (http://localhost:3000)
bun run start            # Start production server
bun run db:seed          # Seed database with demo data
bun test                 # Run unit tests
bun test --watch         # Run tests in watch mode
bun check                # Type check
bun lint --fix           # Lint
bun fmt                  # Format (config in bunfig.toml)
```

## Architecture

This is a task management app with recurring tasks.

**Stack:** Bun runtime, Hono web framework, SQLite database, Alpine.js + Tailwind CSS frontend (via CDN)

**Structure:**

- `server/index.ts` - Hono API routes (thin routing layer)
- `server/main.ts` - Entry point of the compiled executable; `server healthcheck` probes a running server
- `server/db.ts` - Opens the database
- `server/schema.ts` - Schema, migrations and foreign key enforcement; tests use it too
- `server/types.ts` - Shared TypeScript type definitions
- `server/config.ts` - Environment configuration (MAIN_USER, PORT)
- `server/services/` - Business logic layer:
  - `profile.service.ts` - Resolves the single user the app opens with (`resolveMainUser`)
  - `task.service.ts` - Task CRUD, status calculation (`calculateTaskStatus`)
  - `member.service.ts` - Household member CRUD
  - `category.service.ts` - Category CRUD
  - `history.service.ts` - Completion history operations
- `server/utils/` - Pure utility functions:
  - `date.ts` - Date normalization helpers
- `server/__tests__/` - Unit tests (Bun test runner)
- `public/index.html` - Single-page frontend application
- `scripts/seed.ts` - Demo data seeder

**Data Model:**

- The app shows one profile. Rows still carry `user_id` because older databases can hold several users; `MAIN_USER` picks which one
- Task status is computed, never stored: done, upcoming (never completed, not due yet), pending (due today) or overdue
- Due dates must follow from stored dates, never from the current day, or a task never comes due. `last_due_on` is the due date the last completion was for; a late completion leaves the next scheduled weekday or day of month due
- For recurring tasks, `due_date` is the optional first due date
- Task completions form an audit trail of who completed what

**Auth:** None. Anyone who can reach the app has full access, so exposed deployments need an authenticating proxy. Do not add permissive CORS; `csrf()` guards the API against other websites.

**API Pattern:** The main user is resolved once at startup in `server/index.ts` and passed to every service call. Routes delegate to service functions which accept an optional `db` parameter for dependency injection (enables unit testing with in-memory SQLite). Routes return JSON. Non-API routes fall back to `index.html` for SPA routing.

## Docker

### Building and Pushing to Docker Hub

```bash
# Build the image
docker build -t erannave/home-todo-planner:latest .

# Push to Docker Hub
docker push erannave/home-todo-planner:latest

# Or build and push with a specific version tag
docker build -t erannave/home-todo-planner:v1.0.0 -t erannave/home-todo-planner:latest .
docker push erannave/home-todo-planner:v1.0.0
docker push erannave/home-todo-planner:latest
```

The image is distroless: it has no shell, `curl` or Bun, only the executable from `bun compile --trim` and `public/`. `--trim` removes the Bun and Node.js APIs the code never uses, and `bun test` can't detect a wrongly removed one. After upgrading Bun or a dependency, test the built image.

### Running with Docker Compose

```bash
# Create stack.env with your configuration
cp stack.env.example stack.env  # if example exists, or create manually

# Start the container
docker compose up -d
```

The `docker-compose.yml` pulls from Docker Hub (`erannave/home-todo-planner:latest`). Data is persisted to a volume at `/app/data`.

## Portainer Deployment

### Adding External Networks (e.g., Cloudflare Tunnel)

The app has no login: put Cloudflare Access (or similar) in front of the tunnel first.

After deploying the stack in Portainer, you can connect it to external networks (like a Cloudflare tunnel network) using Portainer's web editor:

1. Go to **Stacks** → select the deployed stack
2. Click **Editor** to edit the stack configuration
3. Add the network configuration:

```yaml
services:
  home-todo:
    # ... existing config ...
    networks:
      - default
      - cloudflare-tunnel

networks:
  cloudflare-tunnel:
    external: true
```

4. Click **Update the stack**

This approach keeps the base `docker-compose.yml` portable while allowing environment-specific network configurations to be added via Portainer.
