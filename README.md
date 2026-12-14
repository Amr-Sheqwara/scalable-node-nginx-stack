# Scaled Full-Stack Task & Ops Tracker

A production-style, horizontally scalable containerized web application built with **Nginx**, **Node.js (Express)**, **Redis**, and **PostgreSQL**, orchestrated with **Docker Compose**.

Designed to demonstrate real-world distributed backend patterns: dynamic reverse-proxy load balancing across scaled Node.js containers, shared Redis rate limiting and versioned read-through caching, network isolation, graceful `SIGTERM` shutdown, and automated CI.

---

## Architecture

```text
Browser
  |  HTTP :80
  v
Nginx (frontend)                      [frontend-net]
  |-- "/"       --> Frontend/index.html (static, zero Node.js load)
  |-- "/api/*"  --> Docker DNS (127.0.0.11, TTL 5s)
                      |
                      +--> backend-1 | backend-2 | backend-3 (:3001 internal)
                             [frontend-net, backend-net]
                                |
    +---------------------------+---------------------------+
    |                                                       |
    v                                                       v
Redis :6379                                          PostgreSQL :5432
(shared rate-limit + versioned cache)                (durable storage)
[backend-net (internal: true)]                       [backend-net (internal: true)]
```

### Engineering Highlights

* **Dynamic Nginx Load Balancing (`nginx/default.conf`)**: Uses Docker's embedded DNS (`resolver 127.0.0.11 valid=5s ipv6=off`) with variable-based `proxy_pass` so `docker compose up --scale backend=3` distributes `/api/*` traffic across all running replicas without stale startup DNS caching.
* **Shared State via Redis (`Backend/src/redis.js`)**:
  * **Distributed Rate Limiting**: Uses `rate-limit-redis` so all Node.js replicas enforce one shared quota per client IP (requires `trust proxy` + `X-Forwarded-For` from Nginx).
  * **Versioned Read-Through Caching**: `GET /api/items` caches query results (`X-Cache: HIT` / `MISS`) and invalidates all filtered views in $O(1)$ time via `INCR items:version` on writes (`POST`, `PATCH`, `DELETE`), avoiding blocking `KEYS *` scans.
* **Zero-Downtime Lifecycle (`Backend/Dockerfile`, `Backend/server.js`)**: Runs `node server.js` directly as PID 1 (with `init: true` in Compose) so `SIGTERM` triggers clean HTTP, Redis, and PostgreSQL shutdowns. `/api/health` returns `503` when PostgreSQL is unreachable.
* **Security & Network Isolation**:
  * Only Nginx exposes host port `80`; `backend`, `redis`, and `db` have no published host ports.
  * `backend-net` is marked `internal: true` so `db` and `redis` cannot initiate outbound internet connections.
  * Non-root `USER nodejs`, `no-new-privileges:true`, `helmet()`, `16kb` JSON body limit, parameterized SQL queries, and restricted `CORS_ORIGIN`.
* **Live Telemetry UI (`Frontend/index.html`)**: Displays the active `X-Instance-Id` container hostname, `X-Cache` status, and DB/Redis health on every request.

---

## Services & Network Isolation

| Service | Host Port | Container Port | Network(s) | Description |
| --- | --- | --- | --- | --- |
| `frontend` | `80` | `80` | `frontend-net` | Nginx `1.27-alpine` reverse proxy, edge rate limiter, static UI |
| `backend` | - | `3001` | `frontend-net`, `backend-net` | Stateless Node.js 20 REST API (horizontally scalable) |
| `redis` | - | `6379` | `backend-net` | Redis `8-alpine` shared cache and rate-limit store |
| `db` | - | `5432` | `backend-net` | PostgreSQL `15-alpine` with persistent volume `postgres-data` |

---

## Quick Start

### Prerequisites

* [Docker](https://www.docker.com/) and Docker Compose v2

### 1. Configure Environment Variables

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

### 2. Build and Start (3 Backend Replicas by Default)

```bash
docker compose up -d --build
```

Scale to a different replica count at any time:

```bash
docker compose up -d --scale backend=5
```

Open **http://localhost** in your browser.

---

## Verifying Load Balancing, Caching, and Failover

### Check replica distribution and shared Redis rate limiting

```bash
for i in $(seq 1 6); do
  curl -sI http://localhost/api/health | grep -iE "x-instance-id|ratelimit-remaining"
done
```

### Check Redis cache `MISS` -> `HIT` across different replicas

```bash
curl -sI http://localhost/api/items | grep -iE "x-cache|x-instance-id"
curl -sI http://localhost/api/items | grep -iE "x-cache|x-instance-id"
```

### Test container failover

```bash
docker stop docker_project-backend-2
curl -i http://localhost/api/health
```

---

## Running Backend Tests

```bash
cd Backend
npm ci
npm run check
npm test
```

To run the integration suite against real PostgreSQL and Redis instances:

```bash
DATABASE_URL="postgresql://ci_user:ci_password@localhost:5432/ci_db" REDIS_URL="redis://localhost:6379" npm run test:integration
```

GitHub Actions (`.github/workflows/ci.yml`) runs `npm run check`, `npm test`, `npm audit --omit=dev --audit-level=high`, `npm run test:integration` (against `postgres:15-alpine` and `redis:8-alpine` service containers), `docker compose config -q`, and `docker compose build backend` on every push and pull request.

---

## Architectural Trade-Offs

* **HTTP only (no TLS)**: Configured for local Docker Compose; in production, terminate HTTPS in front of Nginx (e.g., Let's Encrypt or a cloud load balancer) and add HSTS.
* **No authentication**: Kept as a single public board to stay focused on stateless scaling, caching, and container orchestration (session/JWT storage would plug directly into Redis).
* **DNS round-robin vs. `least_conn`**: Using `resolver 127.0.0.11` with a variable `proxy_pass` enables elastic `--scale backend=N` discovery, at the cost of open-source Nginx's static `upstream` `least_conn` and `keepalive` features.

---

## API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Dependency-aware health check (`200` when DB connected, `503` when degraded) |
| `GET` | `/api/items` | List tasks (`?status=`, `?priority=`, `?q=`, `?limit=`, `?offset=`) with Redis caching |
| `POST` | `/api/items` | Create a task (`{ "name": "...", "priority": "low\|medium\|high", "status": "todo\|in_progress\|done" }`) |
| `PATCH` | `/api/items/:id` | Partially update `name`, `status`, or `priority` |
| `DELETE` | `/api/items/:id` | Delete a task by ID (`400` on invalid ID, `404` if not found) |

---

## Project Structure

```text
.
├── .github/
│   └── workflows/
│       └── ci.yml
├── Backend/
│   ├── src/
│   │   ├── routes/
│   │   │   └── items.js
│   │   ├── app.js
│   │   ├── config.js
│   │   ├── db.js
│   │   └── redis.js
│   ├── tests/
│   │   ├── integration.test.js
│   │   └── items.test.js
│   ├── .dockerignore
│   ├── Dockerfile
│   ├── init.sql
│   ├── package.json
│   ├── package-lock.json
│   └── server.js
├── Frontend/
│   └── index.html
├── nginx/
│   └── default.conf
├── .env.example
├── .gitignore
├── docker-compose.yml
└── README.md
```
