# agy-gpt-gateway

A Windows-first loopback gateway that exposes configured GPT models to Antigravity via the Gemini wire protocol. It uses Node.js 24 built-ins and requires no npm install.

## Quick Start (Double-Click)

1. Install Node.js 24 and double-click `agy-gpt.bat`.
2. Choose **1** to detect Antigravity Desktop and IDE, set up the integrations found, and start the gateway in the background. The Startup entry launches the gateway when you sign in.
3. Restart the IDE if it was open. If you use the Desktop App, quit it and reopen it from the **Antigravity (GPT-6.2)** desktop shortcut.

Use menu options **2**, **5**, and **6** to check status, stop the gateway, or uninstall. From a terminal, run `agy-gpt.bat install --dry-run` or `agy-gpt.bat uninstall --dry-run` to preview changes.

## Run locally

```powershell
node --version
npm start
npm run status
npm run test-tools
npm test
```

The gateway listens on `127.0.0.1:24181` by default. `test-tools` makes a real upstream request and checks that `get_weather` arrives with the expected thought signature. It starts a temporary local listener when needed. `npm test` uses local fixtures.

By default, `codex-local` reads `%USERPROFILE%\.codex\auth.json` when a model request arrives and saves successful credential refreshes there atomically. For API-key auth, copy `config.example.json` to `config.local.json`, set `authMode` to `openai-api`, and set `OPENAI_API_KEY` in your session. Point `AGY_GPT_GATEWAY_CONFIG` at the custom file with an absolute path. Model access depends on the selected upstream account.

The gateway supports Gemini generation, SSE streaming, and local token estimates. It holds encrypted reasoning in a bounded memory cache for tool-call replay. `GET /healthz` reports liveness. `GET /stats` reports request and token counts, including cached input tokens.

## Add a model

1. In `agy-gpt.bat`, choose **8** to list model IDs for your Codex login.
2. In `gateway/config.json`, copy an entry inside `models` and customize it. Give it a unique `id` and `alias`, and set the display name, token limits, reasoning support, and roles for that model.
3. Choose the levels your model supports from `low`, `medium`, `high`, and `xhigh`. Set `defaultEffort` to one of the listed levels.
4. Close Antigravity and stop the gateway with menu option **5**. To reopen Antigravity Desktop, choose **4**. For the IDE, run `agy-gpt.bat start` before reopening it.

Models are listed in configuration order. Each effort uses one Antigravity catalog slot, and the gateway skips a model if there are too few free slots for all its levels. `test-tools` uses the first configured model. Older configs with a single `model` object are also accepted.

## Windows integration

- **Antigravity Desktop**. Close Antigravity and run `windows\launch-antigravity.cmd`. It starts the gateway if needed, waits for health, and passes the endpoint settings to Antigravity. The launcher looks for the app in Local AppData and Program Files. Hidden startup output goes to `gateway.log`.
- **Antigravity IDE**. Start the gateway, close the IDE, then run `node src/cli.mjs sync-ide --dry-run`. Run `node src/cli.mjs sync-ide` to apply the preview and reopen the IDE. The first write to existing settings creates `settings.json.agy-gpt-gateway.bak`. Existing real Gemini keys and remote Gemini base URLs are preserved. The Windows launch and IDE sync commands target the default port.

## Uninstall

Close Antigravity. Choose **6** in `agy-gpt.bat` or run `agy-gpt.bat uninstall` to stop the gateway and remove its Startup entry, desktop shortcut, IDE settings entries, and PowerShell profile blocks. The IDE settings backup remains available. If the dummy gateway key is active in the current PowerShell session, run `.\windows\scrub-env.ps1` to clear the session's gateway variables.
