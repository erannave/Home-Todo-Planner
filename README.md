# Todo Planner

A task management app with recurring tasks, built with Bun and SQLite.

## Features

- **Recurring Tasks**: Every task has a custom repeat interval (e.g., every 3 days, every week)
- **Task Status**: Tasks show as Done (green), Due Today (yellow), Overdue (red), or Upcoming (gray) when not due yet and never completed
- **First Due Date**: Optionally choose when a new recurring task starts
- **Undo**: Take back a completion right after marking a task as done
- **Members**: Add members to assign tasks and track completions
- **Categories**: Organize tasks by room/area (Kitchen, Bathroom, Garden, etc.)
- **Completion History**: Track who completed what and when
- **Dark Theme**: Turn it on in Settings; saved per device
- **Single Profile**: Opens directly, no login; one shared profile with named members inside

## Tech Stack

- **Runtime**: [Bun](https://bun.sh/)
- **Backend**: [Hono](https://hono.dev/)
- **Database**: SQLite (Bun's built-in SQLite)
- **Frontend**: Alpine.js + Tailwind CSS (via CDN)

## Getting Started

### Prerequisites

- [Bun](https://bun.sh/) 1.5 or later (`bun check`, `bun lint` and `bun fmt` are built in)

### Installation

```bash
# Install dependencies
bun install

# Seed the database with demo data (optional)
bun run db:seed

# Start the development server
bun run dev
```

The app will be available at <http://localhost:3000>

### Production Build

```bash
# Build standalone binary
bun run build

# Run the compiled server
./dist/server
```

### Docker

```bash
# Build the image
docker build -t home-todo-planner .

# Run with bind mount (data persists on host)
docker run -p 3000:3000 -v ./data:/app/data home-todo-planner

# Or use a named volume
docker run -p 3000:3000 -v todo-data:/app/data home-todo-planner
```

The image is distroless and has no shell, so `docker exec ... sh` doesn't work. Its health check is built in: remove any `healthcheck` that calls `curl` from your own compose file or Portainer stack.

### Docker Compose

```bash
# Start the app
docker compose up -d

# View logs
docker compose logs -f

# Stop the app
docker compose down
```

Configuration is in `stack.env`:

```env
PORT=3000
# MAIN_USER=your-username  # Only with several users, see "Upgrading from a version with logins"
DATA_PATH=/path/to/local/data  # Optional: use local path instead of Docker volume
```

### Portainer Deployment

1. Push this repo to GitHub/GitLab
2. In Portainer: **Stacks → Add Stack → Repository**
3. Enter your repository URL
4. Deploy — Portainer will use `docker-compose.yml` and `stack.env`

To use a local mount path, either:

- Set `DATA_PATH` in `stack.env` before pushing
- Or add `DATA_PATH` in Portainer's environment variables when deploying

### Environment Variables

| Variable        | Default            | Description                                                                             |
| --------------- | ------------------ | --------------------------------------------------------------------------------------- |
| `PORT`          | `3000`             | Server port                                                                             |
| `DATABASE_PATH` | `./data/chores.db` | SQLite database path                                                                    |
| `MAIN_USER`     | _(unset)_          | Username whose data the app opens with; only needed when the database has several users |
| `TZ`            | `UTC` in Docker    | Time zone that decides when a new day starts, e.g. `Europe/Berlin`                      |
| `DATA_PATH`     | `todo-data`        | Docker volume or local path for data persistence                                        |

### Security

The app has no login: anyone who can reach it can read and change everything. Keep it on a trusted network, or put an authenticating proxy (e.g. Cloudflare Access) in front of it before exposing it through a tunnel.

### Upgrading from a version with logins

Back up the database first, then start the new version:

- **One user in the database**: nothing to do, the app opens with that user's data.
- **Several users**: the server refuses to start and logs the existing usernames. Set `MAIN_USER` to the one to open and restart.

Other users' data stays in the database untouched but hidden; change `MAIN_USER` to switch. `ALLOW_SIGNUPS` and `SECURE_COOKIES` no longer do anything and can be removed.

## Project Structure

```text
├── server/
│   ├── index.ts    # Hono API server
│   └── db.ts       # SQLite database setup
├── public/
│   └── index.html  # Frontend SPA (Alpine.js)
├── scripts/
│   └── seed.ts     # Database seeding script
└── package.json
```

## API Endpoints

### System

- `GET /api/health` - Health check endpoint

### Tasks

- `GET /api/tasks` - List all tasks with status
- `POST /api/tasks` - Create task
- `PUT /api/tasks/:id` - Update task
- `DELETE /api/tasks/:id` - Delete task
- `POST /api/tasks/:id/complete` - Mark task as done; returns the `completion_id`
- `POST /api/tasks/postpone-all` - Postpone all recurring tasks by `days`

### Categories

- `GET /api/categories` - List categories
- `POST /api/categories` - Create category
- `PUT /api/categories/:id` - Update category
- `DELETE /api/categories/:id` - Delete category

### Members

- `GET /api/members` - List members
- `POST /api/members` - Add member
- `PUT /api/members/:id` - Update member
- `DELETE /api/members/:id` - Remove member

### History

- `GET /api/history` - Get completion history (last 100)
- `DELETE /api/history/:id` - Delete an entry; deleting a task's latest one undoes that completion
- `DELETE /api/history` - Clear the history, keeping all due dates

## License

MIT
