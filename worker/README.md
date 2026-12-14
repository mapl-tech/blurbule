# The video worker

Blurbule's website runs on Netlify, which can't compress video. This small program does it, on a computer of its own:

- **Tutorial videos.** An artist's upload (up to 4 GB and 45 minutes) is compressed to 500 MB or less, cut into
  6-second pieces for smooth streaming, and its sound is kept on its own for drafting captions. The look gets the new
  video, and the artist is told.
- **Session recordings.** Once a live session is over, its recording is joined up and made about half the size.

It takes one video at a time from a queue in the database, so nothing is lost while it's off: videos wait, and it
carries on when it's back. Artists see how far their video has got on the look's page.

## What it needs

- **A computer that stays on.** A small Linux server is best: 4 CPU cores, 8 GB of memory and 40 GB of disk is plenty
  (2 cores work, just more slowly). A Mac that never sleeps works too.
- **Its settings**, below. ffmpeg comes with it, so nothing else needs installing.
- Without Docker: Node.js 22.18 or newer.

## Settings

| Setting | What it is |
| --- | --- |
| `DATABASE_URL` | The database. Best: its own limited login (next section). The site's own `DATABASE_URL` also works. |
| `STORAGE_ENDPOINT` | Where photos and videos are kept: the same value as on Netlify. |
| `STORAGE_BUCKET` | The same value as on Netlify. |
| `STORAGE_ACCESS_KEY_ID` | The same value as on Netlify. |
| `STORAGE_SECRET_ACCESS_KEY` | The same value as on Netlify. |
| `SITE_URL` | `https://blurbule.com`. With the next setting, the site is told the moment a video is ready. |
| `VIDEO_WORKER_SECRET` | The same value as on Netlify. Without these two, the site still takes each video in when its artist's page next checks, or within 5 minutes. |
| `STORAGE_REGION` | Optional: `auto` unless set, which is what Cloudflare R2 wants. |
| `VIDEO_WORK_DIR` | Optional: the folder for videos in progress (a temporary folder unless set). It needs room for the largest upload and what's made from it: about 5 GB. |
| `FFMPEG_PATH` | Optional: a different ffmpeg to use. It needs H.264 (libx264) and MP3 (libmp3lame). |

Keep them in a file only you can read (`chmod 600`), never in the project's code.

## Its own database login (recommended)

The worker only needs the video queue, the files list, recordings and one line in settings. Giving it a login allowed
just those means that if its server were ever broken into, people's accounts, payments and messages would stay out of
reach.

1. On your own computer, at the top of the project (where the site's `.env` is):

   ```sh
   node worker/make-role.mjs --site-env .env > worker-role.sql
   ```

   It writes the worker's `DATABASE_URL` to `worker-db.env` (readable by you only) and the SQL to `worker-role.sql`.
   The password isn't in the SQL: Supabase only gets a fingerprint of it.
2. In Supabase, open the SQL editor, paste in what's in `worker-role.sql` and run it. Do this after the site's tables
   exist.
3. Use the `DATABASE_URL` from `worker-db.env` in the worker's settings, then delete both files.

Running it again makes a new password; the old one stops working once you run the new SQL.

## On a Linux server, with Docker

Once, on the server (as a user who can run Docker; the server needs read access to the GitHub repository, which a
deploy key gives it):

```sh
git clone git@github.com:mapl-tech/blurbule.git && cd blurbule
sudo mkdir -p /etc/blurbule && sudo nano /etc/blurbule/worker.env   # the settings above, one per line: NAME=value
sudo chmod 600 /etc/blurbule/worker.env
docker build -f worker/Dockerfile -t blurbule-video-worker .
docker run -d --name blurbule-video-worker --restart unless-stopped \
  --env-file /etc/blurbule/worker.env --stop-timeout 30 blurbule-video-worker
```

It starts again by itself after a restart. Useful after that:

- **See what it's doing:** `docker logs -f blurbule-video-worker`
- **Update it** after a change to the site: `git pull`, the `docker build` line again, then
  `docker rm -f blurbule-video-worker` and the `docker run` line again.
- **Stop it:** `docker stop blurbule-video-worker`. What it was working on goes back in the queue.

Only the worker's own files go into its image (`worker/Dockerfile.dockerignore`): never `.env`, the database or
anyone's photos.

## On a Mac

At the top of the project, with the settings in `.env`:

```sh
npm ci
npm run video-worker
```

Ctrl+C stops it. To keep it running when you're logged in, save this as
`~/Library/LaunchAgents/com.blurbule.video-worker.plist`, with your own paths, then run
`launchctl load ~/Library/LaunchAgents/com.blurbule.video-worker.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.blurbule.video-worker</string>
  <key>WorkingDirectory</key><string>/Users/you/blurbule</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/npm</string><string>run</string><string>video-worker</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin</string></dict>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>/Users/you/Library/Logs/blurbule-video-worker.log</string>
  <key>StandardErrorPath</key><string>/Users/you/Library/Logs/blurbule-video-worker.log</string>
</dict>
</plist>
```

The Mac mustn't sleep while videos are waiting: in System Settings (Energy, or Battery › Options on a laptop), turn on
the setting that prevents automatic sleeping when the display is off. A laptop still sleeps on battery and when its lid
is closed: videos wait safely meanwhile, and when the Mac wakes the worker carries on with new database connections
(the log says how long it was asleep).

## Knowing it's working

- **Admin › Storage** shows when the worker was last seen.
- If videos have waited half an hour and the worker hasn't been seen, our team is emailed (at most twice a day).
- Its log has a line for each video, with how long each step took. This one is the 40-second test video:
  `Job … is ready: 19 MB in 7 pieces (download 0.1 s, encode 10.1 s, upload 0.1 s).`

## When something goes wrong

- **It stops, or its computer does.** Videos wait in the queue. One it was working on goes back in the queue at once if
  it was stopped, or 10 to 15 minutes later if its computer went off.
- **A video can't be used** (not a video, too long, damaged). The artist is told why on the look's page and by email,
  and the look keeps the video it had.
- **Storage or the database is out of reach for a moment.** It tries again 2 minutes later, then 4 minutes after
  that. If the third try fails too, the artist is told the video couldn't be processed.

## More than one

Two or more workers can run at once, on one computer or several: each takes a different video. Recordings give way to
tutorial uploads, because artists are waiting for those.
