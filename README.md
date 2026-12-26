# AgentLint

**An agentic website that audits other agentic websites.**

AgentLint publishes its own agent network in `agent-manifest.json`, runs that network in your browser, and
checks another published agentic website against the
[Worldwide Agentic Web MVP profile 0.2](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md).
It gives a pass, a fail or a warning for each check, with the reason.

It is built for the Cognizant **Open Agentic Web Challenge**. There are no dependencies, no build step and no backend.

![The AgentLint page after an audit](docs/screenshot.png)

---

## What it does

1. You give it a URL: a site base such as `https://example.com/agents/`, or a peer-network URL such as
   `https://example.com/agents/transit`.
2. The front agent `desk` passes the request to `lint_auditor`.
3. `lint_auditor` calls the site action `website_audit_site`. The action fetches the public files **in your browser**:
   `agent-manifest.json`, the resolved network file, `links.json`, and an optional A2A card.
4. The auditor validates them: shape, exact network name, front agent, reachable agents, cycles, peer policy, CORS.
5. `desk` returns the report. The panel on the right shows every check and the trace of agents, actions and peer
   contacts.

A pass means: **another browser can read these files and run this graph.** It does not vouch for the publisher, and it
does not test the publisher's server. The page says so in the report.

The site needs no key. It ships a small scripted router so every check works with no account. Add an OpenAI-compatible
router and a key in **AI model settings** for open questions; the key stays in `localStorage` on this origin and goes
only to that router.

It also includes a second, independent agentic site in `peer/`. AgentLint can load its agent network after your consent
when it runs on another origin, and run it in this tab with the caller's router. That exercises the profile's
cross-site rules: discovery by exact name, consent before contact, the caller's inference, private context withheld, and
fail-closed errors.

## Run it

You need Node.js 20 or newer. There is nothing to install.

```shell
npm start
```

Then open <http://localhost:3000/>. The second command line that `npm start` prints is the sample peer site on another
origin: <http://localhost:3001/harbor_ledger>.

Try these:

| Action | What it shows |
| --- | --- |
| Click **Audit the sample peer site** | The full chain: front agent, internal agent, site action, report. |
| Click **Audit the peer on another origin** (local only) | A consent dialog for `http://localhost:3001`, then the peer network loads and runs in this tab. |
| Click **Ask the peer about ferry fares** | A peer network call, with the answer returned through the caller's tool result. |
| Paste your own site URL | Your manifest checked the way another site's browser sees it. |

Checks:

```shell
npm test     # 45 tests, node:test, no dependencies
npm run check # audits this repository's own published files, offline
```

## What the audit checks

| Check | Required? | What a pass means |
| --- | --- | --- |
| `agent-manifest.json` is public | yes | The site base returns JSON with `networks`. |
| Other origins can read it | yes | Proven by this tab reading a different origin. A same-origin read proves nothing, and the report says so. |
| Manifest shape | yes | Each network has `name`, `front_man` and `hocon`. |
| Exact network name | yes | The requested name is published. If not, the audit fails and never picks another network. |
| Network definition is public | yes | The `hocon` path returns a JSON object. |
| Resolved data | yes | No includes and no `${...}` substitutions left. |
| Agents are valid | yes | Every agent has `name` and `function.description`; every target is an agent in the network or an http(s) URL. |
| Front agent is published | yes | `front_man` names one of the agents. |
| Agents are reachable, no cycles | warning / fail | Reachable from the front agent; a cycle is an error because no runtime can bound it. |
| Peer policy | warning | Each cross-origin peer is listed in `allowed_peers`, or the publisher allows `*`. A runtime still asks the visitor. |
| `links.json` | optional | The publisher's symbolic peer bindings are public. Missing is a warning. |
| A2A Agent Card | optional | `/.well-known/agent-card.json` exists. Missing is a note. |

A fail on a required check makes the verdict **not conforming**. Warnings and notes do not.

## Use the SDK in your own project

`src/` is plain ES modules and works in a browser or in Node. It has no dependencies.

```js
import { auditSite, AgentRuntime, createOpenAIRouter, ConsentGate } from './src/index.js';

const report = await auditSite('https://peer.example/agents/transit', { origin: location.origin });
console.log(report.conforming, report.text);

const runtime = new AgentRuntime({
  router: createOpenAIRouter({ baseUrl: 'https://api.otari.ai/api/v1', model: 'alibaba/qwen3.8-flash', apiKey }),
  actions: [{ name: 'audit_site', description: 'Audits a site.', effect: 'read', parameters: schema, handler }],
  consent: new ConsentGate({ confirm: askTheVisitor }),
  allowedPeers: ['*'],
});

const { answer, trace } = await runtime.run({ network, frontMan: 'desk', input: 'Audit https://example.com/' });
```

| Module | Purpose |
| --- | --- |
| `src/manifest.js` | Manifest rules, peer-URL to site-base parsing, discovery by exact name. |
| `src/network.js` | Network validation, target classification, reachability, cycle detection, peer policy. |
| `src/runtime.js` | The graph runner: tool schemas, budgets, consent, actions, peer loading, fail-closed errors. |
| `src/router.js` | OpenAI-compatible router and a scripted router, behind one `chat()` interface. |
| `src/consent.js` | Origin-scoped consent that says no when nobody can ask. |
| `src/audit.js` | The conformance checks and the plain-text report. |
| `src/fetch-json.js` | Fetch with a timeout that never throws. |

## How it maps to the profile

| Profile requirement | Where it lives |
| --- | --- |
| Data-only network in the Neuro SAN model, JSON for the browser | `agent_lint.network.json`, validated in `src/network.js` |
| Manifest with `name`, `front_man`, `hocon`, router hint, peer policy | `agent-manifest.json` |
| Browser execution with no server runtime | `src/runtime.js`, `app.js` |
| Pluggable inference, default demo router, BYOK | `src/router.js`, **AI model settings** |
| Peer-network URL resolved by exact name | `src/manifest.js` `discoverNetwork()` |
| Consent before each third-party contact, scoped to the origin, including a third-party manifest fetch | `src/consent.js`, the audit action, the consent dialog |
| The peer runs with the caller's router, not its own | `callPeer()` reuses `this.router` and ignores the peer's `llm_router` |
| Private context denied across origins by default | The runtime never forwards `privateContext` to a peer; a test proves it |
| Bounded execution | `maxAgentCalls`, `maxDepth`, `maxStepsPerAgent`, `maxElapsedMs`, plus a repeated-call stop |
| Fail closed and report failures | Errors become tool results with `ERROR:`, or stop the run with a reason |
| Local site actions with schema and effect | `audit_site` in `app.js`; reads run, writes need confirmation |
| Optional peer link map | `links.json` in the root and in `peer/` |

## Known limits

These are outside the MVP profile, and the code says so where it matters.

- **No MCP transport.** An MCP link is shown as a capability, and calling it fails closed with a clear message.
- **No coded-tool bundles.** Only published data is loaded; no publisher JavaScript runs here.
- **Actions stay on their own origin.** A peer network gets no actions from the caller.
- **Tab-scoped.** The runtime lives while the page is open.
- **CORS is inferred.** A cross-origin fetch that succeeds proves the host allows it; the browser does not expose the
  header itself. A redirect to a new origin is a new destination for consent.
- **It checks published files, not behaviour.** Instructions can be wrong, and a conforming site can still be
  untrustworthy. The report says this.

## Project layout

```
agent-manifest.json        this site's manifest (public, CORS)
agent_lint.network.json    the published network: desk -> lint_auditor
links.json                 symbolic peer bindings
index.html, styles.css     the page
app.js                     UI, the audit_site action, consent dialog, BYOK settings
demo-script.js             the scripted router's script (no key needed)
src/                       the SDK: manifest, network, runtime, router, consent, audit
peer/                      a second sample agentic site (Harbor Ledger, demo data)
scripts/serve.mjs          static server with CORS, two origins
scripts/check-published.mjs audits this repository offline
test/                      45 tests with node:test
DEMO.md                    a two-minute demo script
SUBMISSION.md              the Devpost submission text and checklist
```

## Licence

MIT. See [LICENSE](LICENSE).

The sample peer site, its timetable and its fares are invented. The profile and the reference runtime belong to
Cognizant AI Lab, MIT Media Lab's NANDA program, Mozilla Otari and AWS; this project is an independent implementation.
