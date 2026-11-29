# Colab as a background tool for agents (research 2026-11-29)

Goal (owner): agents run Colab notebook jobs on the owner's Mac, on his own Google account and Colab plan, without disturbing him while he works.

## How Google's local colab-mcp attaches

Source read: [googlecolab/colab-mcp](https://github.com/googlecolab/colab-mcp) (`src/colab_mcp/session.py`, `websocket_server.py`).

- It is a stdio MCP proxy. On start it opens a WebSocket server on `localhost`, random port, with a random token, that accepts only the origins `https://colab.research.google.com` and `https://colab.google.com`, and one client at a time.
- Before a notebook is attached it exposes one tool, `open_colab_browser_connection`. That tool calls Python `webbrowser.open_new("https://colab.research.google.com/notebooks/empty.ipynb#mcpProxyToken=<token>&mcpProxyPort=<port>")` and waits up to 60 s for the page to connect back. On success it sends `tools/list_changed` and proxies the tools the Colab page itself serves (notebook editing and running).
- Any browser and any tab work, as long as it is signed in to Colab and can reach `localhost`. `webbrowser` honours `$BROWSER`, which is how this fork steers the open into a background window (see below).
- Found in the live test: the Colab page then shows its own dialog, **"Connect to a local Colab MCP server [Cancel] [Connect]"**. Nothing attaches until someone clicks Connect. It is a consent gate against other local programs, so agents do not click it.
- Chrome also lists the page's Local Network Access permission as `prompt` (`navigator.permissions.query({name:'local-network-access'})`). Whether Chrome shows a second prompt after Connect was not seen, because Connect was never clicked.

## Options that do not disturb the owner (macOS)

| Option | What it costs | Verdict |
|---|---|---|
| **A. Hosted endpoint** `https://colaboratory.googleapis.com/mcp`: no browser at all | One-time setup by the owner: a Google Cloud project on his account, the API enabled, a desktop OAuth client, one consent. Refresh tokens last 7 days while the OAuth app is in "Testing" | **Recommended for unattended jobs.** Nothing opens on the Mac, and it has `get_subscription` and `list_runtime_specs`. Text output only |
| **B. Background window of the same Chrome profile** (this PR: `opencli colab open`) | Opens in opencli's own adapter window, created with `focused: false`, so Chrome is not raised. Every colab-mcp start needs the owner's one click on "Connect to a local Colab MCP server" | **Works now** for running in the owner's browser. One click per attach |
| C. Window on another Space or minimised | Same as B, plus moving the window by hand. A minimised window is "hidden" to Chrome just like a covered one | No gain over B |
| D. Second Chrome profile or the agents' Gmail (`g36cue2u`) | Breaks the Colab rule against multiple accounts | **Not allowed** |
| E. Headless Chrome or automation-evasion flags | Hides automation from Google | **Not allowed** |

Background throttling: the test notebook ran in a hidden document (`document.visibilityState = "hidden"`). The runtime connected in about 25 s and `print(6*7)` returned `42`. Chrome throttles timers in hidden tabs, but this run was not affected: socket messages are events, not timers, and the kernel runs on Google's VM. Not checked: long jobs (more than 5 minutes hidden, when Chrome's heavier throttling starts) and Memory Saver discarding the tab. Mark the tab or `colab.research.google.com` "always keep active" in Chrome's Performance settings if long browser jobs are planned (owner setting).

## Hosted endpoint: steps for the owner (option A)

From the [MCP reference](https://developers.google.com/colab/api/reference/mcp), [enable MCP servers](https://docs.cloud.google.com/mcp/enable-disable-mcp-servers) and [authenticate](https://docs.cloud.google.com/mcp/authenticate-mcp). A [field report](https://lilting.ch/en/articles/google-colab-remote-mcp-connection) shows it working on a Colab Pro account, with scope `https://www.googleapis.com/auth/colaboratory` and eligible GPUs T4, L4, A100 and G4. This was not tested on the owner's account.

1. In the Google Cloud console, signed in with the owner's Colab account, create or pick a project (`gcloud projects create <id>` works too).
2. `gcloud services enable colaboratory.googleapis.com --project <id>` (needs Service Usage Admin on the project, which the owner has as its creator).
3. APIs and Services → OAuth consent screen: External, add himself as a test user. For refresh tokens longer than 7 days, publish the app ("In production"). It is still only his own app.
4. Credentials → Create OAuth client ID → Desktop app. Keep the client id and secret in `~/.config/aira/colab-oauth.json` (mode 600), never in a repo.
5. Register the server in Claude Code with that client, for example `claude mcp add --transport http colab-hosted https://colaboratory.googleapis.com/mcp --client-id <id> --client-secret` (Google does not support dynamic client registration, so a pre-made client is required), then run `/mcp` once and consent in the browser.
6. Check: call `get_subscription` (should say Pro) and `list_runtime_specs`.

## Best practices for agent notebook jobs

- **Start and end explicitly.** `colab open` (or `create_runtime`) when the job starts, `colab close` (or `delete_runtime`) when it ends, also after an error. Units burn while a runtime is assigned, not only while a cell runs.
- **Maximum duration per job.** Put a wall-clock limit in the job (`timeout` in the cell, or the agent's own timer) and close when it is reached. Never reconnect automatically after an idle or usage disconnect: report it instead.
- **Checkpoints to Drive.** Mount Drive (`from google.colab import drive; drive.mount('/content/drive')`) and write checkpoints and results there at fixed steps, so a disconnect loses at most one step. Mounting asks the owner for consent the first time.
- **Text-only outputs.** Print short summaries, write large results to Drive files and read them from there. The hosted `execute_code` returns text only.
- **Units.** The Colab page does not show the balance without opening the Resources panel, which these commands never click. `get_subscription` (hosted) gives the tier. Read the balance before large GPU jobs and stay under the monthly cap.
- **Cheapest runtime that works.** Use CPU unless the job needs a GPU. G4 only for jobs that need it.
- **Stop on any Google challenge.** A captcha, verification or usage warning means stop, `colab close`, and report.
- **Data.** No client data or client code goes into Colab.
