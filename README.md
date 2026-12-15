# ASL Data Collection

This Next.js app uses Supabase Auth, Storage, and Postgres. Signed-in users can choose an English sentence, record a WebM/MP4 clip from their browser camera, and save the recording with MediaPipe pose and hand landmarks.

## Supabase setup

The local `.env.local` uses the Supabase project URL and publishable key supplied for this app. Add those same values as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in the Vercel project environment settings.

Create private Storage buckets for the recordings and landmarks. The app currently addresses them by the IDs `ASL videos` and `MediaPipe landmarks`. If the bucket IDs in Storage differ, change those IDs in `components/recording-app.tsx` and `supabase/recording-policies.sql` to match.

Run [`supabase/recording-policies.sql`](supabase/recording-policies.sql) once in the Supabase SQL Editor. It replaces the existing `Allow public metadata inserts` and `Allow public video uploads pgt9zy_0` policies with rules that limit uploads and inserts to the signed-in user's own ID. Confirm that the table has the columns used by the app. The `approved` column is omitted from inserts so its database default remains null.

## Run locally

```bash
npm install
npm run dev
```

Use a modern browser and allow camera access. MediaPipe's WebAssembly files and holistic model are loaded from their public CDNs when the user saves a clip. The app samples the video at 30 frames per second, resizes inference frames to a maximum 960px dimension, and uploads landmarks as JSON (`.json`) containing timestamped pose, left-hand, and right-hand coordinates. Video and landmark objects are stored under `<user-id>/<recording-id>.<extension>` in their respective buckets.
