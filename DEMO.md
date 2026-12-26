# Demo script (under two minutes)

Record the screen, not a slide deck. The challenge asks for a video under two minutes, in a browser, with no
third-party trademarks or copyrighted music. Keep the narration plain.

## Before you record

```shell
npm start
```

1. Open <http://localhost:3000/> in a clean browser window (no saved key), at about 1440 × 900.
2. Use the second origin on port 3001. Do **not** audit it before recording, so the consent dialog is fresh. If you
   already allowed it, click **Forget all decisions** in the Consent panel.
3. Close other tabs. Hide bookmarks.

## Shot list

| Time | On screen | Say |
| --- | --- | --- |
| 0:00 | The page | "This is AgentLint. It is an agentic website whose job is to check other agentic websites." |
| 0:10 | Point at the URL field, then the panel | "It publishes its own agent network as JSON and runs the agents in this tab. No server runs them." |
| 0:18 | Click **Audit the sample peer site** | "I ask it to audit a small site in the same repository. The front desk passes the request to the auditor, and the auditor calls the site's own action." |
| 0:30 | Trace panel fills in; report appears | "The trace shows each agent and action. The report shows a pass or fail for every check, with the reason." |
| 0:45 | Scroll the check list | "It found the manifest, matched the network by its exact name, read the resolved definition, checked the front agent, and confirmed every agent is reachable with no cycle." |
| 0:55 | Point at the CORS note | "This note is honest: the read was same-origin, so it does not claim to prove cross-origin access." |
| 1:00 | Click **Audit the peer on another origin** | "Now a real cross-origin call. The agent asks for my consent first and names the origin and the purpose." |
| 1:10 | Consent dialog: click **Allow for this session** | "The peer network is loaded and runs here, with my router. Its manifest cannot change my model, and it never receives my key." |
| 1:22 | Consent panel; trace `peer ... private context withheld` | "That decision is scoped to that origin, and private context is withheld." |
| 1:30 | AI model settings: paste a key, click **Use this router** | "The demo also works with no key. With a key, any OpenAI-compatible router can drive the same graph." |
| 1:42 | Type an open question, send | "A real model now answers open questions, not just the script." (Show the answer, keep it short.) |
| 1:52 | Close on the page | "AgentLint is open source, MIT licensed, with tests and a small SDK other agentic sites can use." |

## Screenshots to upload

Take three PNG files at about 1440 × 900:

1. The first audit report with the trace (`docs/screenshot.png` is a starting point).
2. The consent dialog with the named origin.
3. The **AI model settings** panel with a real router active and the key field blurred.

Blur or mask any key, and do not show account names or email addresses.

## If a step fails on camera

Do not hide it. Say what failed and use it: the runtime fails closed on purpose, and the report names the failed check.
