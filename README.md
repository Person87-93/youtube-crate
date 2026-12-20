# YouTube Crate

A YouTube-powered vinyl crate for discovering, collecting, and playing videos.

This project builds on the original [The Crate](https://github.com/Person87-93/vinyl-crate) interface and interaction model. The goal is to preserve its record-crate experience while replacing Spotify-specific services with YouTube-supported discovery and playback.

## YouTube API setup

The site uses the YouTube Data API v3 for search and public playlist metadata, plus the official YouTube IFrame Player API for playback.

1. Create a project in [Google Cloud Console](https://console.cloud.google.com/).
2. Enable **YouTube Data API v3**.
3. Create an API key and restrict it to the YouTube Data API.
4. Add an HTTP referrer restriction for the deployed GitHub Pages origin (and localhost while developing).
5. Copy `.env.example` to `.env.local` and set `VITE_YOUTUBE_API_KEY` for local development. For GitHub Pages, you can optionally add a repository Actions variable named `YOUTUBE_API_KEY` under **Settings → Secrets and variables → Actions → Variables**. The website also includes an **API settings** screen where each visitor can enter a key that is saved only in that browser's local storage.

```sh
npm install
npm run dev
```

The API key is necessarily visible to browsers when used by a static GitHub Pages app. A key entered in API settings is stored in that browser's local storage and is not uploaded to this project, but it is still visible to scripts and anyone with access to that browser profile. Referrer and API restrictions are therefore important. Never put an OAuth client secret in this repository.

## API boundaries

- Public video search and public playlist items are supported by the Data API adapter.
- Private playlists and a user's personal library require a separate OAuth authorization flow, which is not part of the current foundation.
- YouTube does not expose Watch Later or watch history through the ordinary Data API, so those features cannot be promised as automatic imports.
- Playback uses YouTube's official embedded player. YouTube controls and any ads served by YouTube remain under YouTube's control.
- Search requests consume Data API quota. Search results and playlist pages are cached in memory for the current page session.

The demo crate can play its included sample videos without an API key. Search and public playlist imports require the restricted API key. The original repository is not modified by work in this repository.
