# 🎬 DhakaFlix Hub (v3) — Stremio Addon & Web Media Portal

A self-hosted **Stremio Addon** and **Web Media Hub** built for DhakaFlix (BDIX), featuring an automated Python catalog indexer, SQLite (WAL) database, token-based user authentication, custom playlists, and a full Admin Dashboard.

![Home Preview](screenshots/home-v4.png)

---

## ✨ Key Features

- **🔌 Stremio Addon Integration:** Stream movies and TV series directly in Stremio using personalized user manifest tokens.
- **🤖 Automated Catalog Crawler:** Built-in Python scripts (`update-catalog.py` & `index-episodes.py`) to periodically scrape, index, and update movies and series episodes automatically.
- **⚡ Fast SQLite (WAL) Storage:** Lightweight, zero-config SQLite database running in Write-Ahead Logging (WAL) mode for high concurrency.
- **🔐 User & Token Management:** Built-in registration, login, user dashboard, and admin-controlled access tokens.
- **📂 Playlists & Admin Panel:** Manage overall playlists, monitor system health, trigger manual catalog refreshes, and control user permissions from a clean web UI.
- **🐳 Docker Ready:** Includes `Dockerfile` and `docker-compose.yml` for one-command deployment.

---

## 🛠️ Tech Stack

- **Backend:** Node.js (`server.js`)
- **Crawler / Indexer:** Python 3 (`update-catalog.py`, `index-episodes.py`)
- **Database:** SQLite3 (WAL Mode)
- **Frontend:** Vanilla HTML5, CSS3, JavaScript (`public/`)
- **Deployment:** Docker & Docker Compose

---

## 🚀 Getting Started

### Option 1: Run with Docker (Recommended)

1. **Clone the repository:**
   ```bash
   git clone https://github.com/<your-username>/dhaka-flix-hub.git
   cd dhaka-flix-hub
   ```

2. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` to customize your port, admin credentials, and refresh intervals.

3. **Start the container:**
   ```bash
   docker compose up -d --build
   ```

The web portal will be available at `http://localhost:3000` (or the port configured in your `.env`).

---

### Option 2: Run Locally (Node.js + Python)

#### Prerequisites
- **Node.js** (v18+ recommended)
- **Python 3.8+** (Ensure `python` / `python3` is added to your system `PATH`)

#### Installation Steps

1. **Install Node.js dependencies:**
   ```bash
   npm install
   ```

2. **Set up environment variables:**
   ```bash
   cp .env.example .env
   ```

3. **Run initial catalog crawl (Optional):**
   ```bash
   python update-catalog.py
   ```

4. **Start the server:**
   ```bash
   npm start
   ```

---

## ⚙️ Environment Configuration (`.env`)

| Variable | Description | Default |
| :--- | :--- | :--- |
| `PORT` | Port where the web server and Stremio addon run | `3000` |
| `CATALOG_REFRESH_HOURS` | Auto-refresh interval in hours (`0` to disable) | `6` |
| `CATALOG_REFRESH_ON_START` | Set to `1` to force a catalog crawl on server startup | `0` |

> **Note for Windows Users:** If background auto-refresh fails with exit code `9009`, disable Windows' built-in Python aliases under **Settings > Apps > Advanced app settings > App execution aliases** (`python.exe` and `python3.exe`) and ensure Python is properly installed in `PATH`.

---

## 📸 Screenshots

| User Dashboard | Admin Dashboard |
| :---: | :---: |
| ![User Dashboard](screenshots/06-user-dashboard.png) | ![Admin Dashboard](screenshots/07-admin-dashboard.png) |

| Movie Details | Series & Episodes |
| :---: | :---: |
| ![Movie View](screenshots/04-movie.png) | ![Series View](screenshots/05-series.png) |

---

## 📁 Project Structure

```text
├── db/                     # SQLite database files (app.db, WAL/SHM)
├── public/                 # Frontend web UI (index.html, app.js, styles.css)
├── screenshots/            # UI preview screenshots
├── tests/                  # Automated smoke tests (smoke.mjs)
├── server.js               # Main Node.js server & Stremio addon endpoints
├── update-catalog.py       # Python script to crawl and update movie/series catalog
├── index-episodes.py       # Python script for indexing TV series episodes
├── Dockerfile              # Docker image definition
├── docker-compose.yml      # Docker Compose service configuration
└── .env.example            # Sample environment configuration
```

---

## ⚠️ Disclaimer

This project is intended for personal, educational, and local BDIX network use only. It does not host any media files; it only indexes publicly accessible directory listings on your local ISP network.
