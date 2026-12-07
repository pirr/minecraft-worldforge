# expbot — headless test player

Joins a test server as `TestBot` (offline mode), prints chat/titles/forms and answers every
form with the first button, so a whole story can be driven from the server console.
You normally do not run it directly: `tools/worldkit/bot.sh` builds it (Docker + Go image) and starts it.

```bash
tools/worldkit/bot.sh start 19242 TestBot   # join the test server on port 19242
tools/worldkit/bot.sh log TestBot           # what it saw
tools/worldkit/bot.sh stop TestBot
```
