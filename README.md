# Oz Unpacked — Automated Australian News Infographic Video Pipeline

A 100% free, serverless pipeline running on **GitHub Actions** that fetches the latest Australian news, generates an engaging 30–45 second script and rich motion-graphics scene metadata using **Gemini (`gemini-4-hydrogen`)**, synthesizes an Australian English voiceover + word-level timestamps with **`edge-tts`**, renders a **1080×1920 (9:16, 30 fps)** Vox-style animated MP4 video with **Remotion (React + TypeScript + SVG animations)**, and auto-publishes it to **Facebook Reels** and **YouTube Shorts**.

## Project Structure

```text
.
├── .github/workflows/auto_news.yml   # Hourly cron + manual trigger workflow (Python + Node.js 20)
├── main.py                           # Pipeline orchestrator
├── news_fetcher.py                   # ABC News (primary) & SBS News (fallback) RSS reader
├── ai_generator.py                   # Gemini API structured motion-graphics script & cue generator
├── video_maker.py                    # edge-tts voiceover + word timings + SFX + Remotion render trigger
├── remotion_studio/                  # React + TypeScript + SVG Remotion motion graphics engine
├── uploader_fb.py                    # Meta Graph API 3-step Facebook Reels uploader
├── uploader_yt.py                    # YouTube Data API v3 Shorts uploader (OAuth2 refresh token)
├── requirements.txt                  # Python dependencies
├── posted_news.txt                   # Tracks posted article URLs to prevent duplicates
└── README.md
```

## Required GitHub Secrets

Go to your GitHub repository → **Settings** → **Secrets and variables** → **Actions** → **Secrets** tab → **New repository secret**, and add:

| Secret Name | Where to Get It |
| :--- | :--- |
| `GEMINI_API_KEY` | Create a free API key in [Google AI Studio](https://aistudio.google.com/apikey). |
| `FB_PAGE_ID` | Your Facebook Page's numeric ID (Facebook Page → **About** → **Page transparency**, or via Graph API Explorer `/me/accounts`). |
| `FB_PAGE_ACCESS_TOKEN` | A **long-lived (never-expiring) Page Access Token** with `pages_show_list`, `pages_read_engagement`, and `pages_manage_posts` permissions from Meta for Developers. |
| `YT_CLIENT_ID` | OAuth 2.0 Client ID (Desktop App) from [Google Cloud Console](https://console.cloud.google.com/) with **YouTube Data API v3** enabled. |
| `YT_CLIENT_SECRET` | OAuth 2.0 Client Secret paired with `YT_CLIENT_ID`. |
| `YT_REFRESH_TOKEN` | One-time OAuth 2.0 refresh token generated with the `https://www.googleapis.com/auth/youtube.upload` scope (see below). |

### Optional Repository Variables

Under **Settings** → **Secrets and variables** → **Actions** → **Variables**, you can optionally set:

- `DRY_RUN`: Set to `true` to disable publishing on scheduled runs and upload `output.mp4` + `metadata.json` as a downloadable GitHub Actions Artifact instead.
- `TTS_VOICE`: Defaults to `en-AU-WilliamNeural`. Switch to `en-AU-NatashaNeural` for a female Australian voice.

## Generating Your YouTube Refresh Token (One-Time Local Step)

1. In Google Cloud Console, enable **YouTube Data API v3**, configure the OAuth consent screen (add your YouTube channel email as a Test User, or publish the app to avoid 7-day token expiry in Testing mode), and create an **OAuth client ID** of type **Desktop app**.
2. Run this one-time snippet locally (with `google-auth-oauthlib` installed):

```python
from google_auth_oauthlib.flow import InstalledAppFlow

flow = InstalledAppFlow.from_client_config(
    {
        "installed": {
            "client_id": "YOUR_YT_CLIENT_ID",
            "client_secret": "YOUR_YT_CLIENT_SECRET",
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
            "redirect_uris": ["http://localhost"],
        }
    },
    scopes=["https://www.googleapis.com/auth/youtube.upload"],
)
creds = flow.run_local_server(port=0, access_type="offline", prompt="consent")
print("YT_REFRESH_TOKEN:", creds.refresh_token)
```

Copy the printed refresh token into the `YT_REFRESH_TOKEN` GitHub Secret.

## Getting a Never-Expiring Facebook Page Access Token

1. Create an app in [Meta for Developers](https://developers.facebook.com/) and open **Graph API Explorer**.
2. Select your app, request permissions `pages_show_list`, `pages_read_engagement`, and `pages_manage_posts`, and generate a short-lived **User Access Token**.
3. Exchange it for a 60-day User Access Token via the **Access Token Debugger** (click **Extend Access Token**).
4. Call `GET https://graph.facebook.com/v21.0/me/accounts?access_token=LONG_LIVED_USER_TOKEN` — the `access_token` returned for your Page is a **never-expiring Page Access Token**. Save it as `FB_PAGE_ACCESS_TOKEN`.

## Testing Safely with `DRY_RUN`

1. Add at least `GEMINI_API_KEY` to your repository secrets.
2. Go to the **Actions** tab → **Oz Unpacked Auto News Pipeline** → **Run workflow**.
3. Set **dry_run** to `true` and click **Run workflow**.
4. Once complete, download the `oz-unpacked-preview-<run_number>` artifact from the run summary to inspect `output.mp4` and `metadata.json`.

`DRY_RUN=true` does not publish to Facebook or YouTube and does not modify `posted_news.txt`.

## Running Locally

```bash
pip install -r requirements.txt
export GEMINI_API_KEY="your-key"
export DRY_RUN="true"
python main.py
```

Make sure `ffmpeg` is installed on your PATH (`sudo apt install ffmpeg` on Ubuntu/Debian, `brew install ffmpeg` on macOS, or `winget install Gyan.FFmpeg` on Windows).
