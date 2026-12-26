# Devpost submission

Everything below is ready to paste. Fill in **your** deployed URL and video link.

## Before you submit

1. **Push the repository.** Create `https://github.com/gsid616-sketch/agentlint` as a public repo, then:
   ```shell
   git add -A
   git commit -m "AgentLint: an agentic website that audits agentic websites"
   git branch -M main
   git remote add origin https://github.com/gsid616-sketch/agentlint.git
   git push -u origin main
   ```
   The MIT licence and a public repo are required by the challenge rules.
2. **Deploy the static site.** The repo root is the site. It has no build step.
   - Netlify: drag the folder onto <https://app.netlify.com/drop>. It sends `Access-Control-Allow-Origin: *`.
   - GitHub Pages: Settings → Pages → Source: `main`, folder `/`. The site is at
     `https://gsid616-sketch.github.io/agentlint/`.
   - Cloudflare Pages: framework preset **None**, build command empty, output directory `/`.
3. **Check the deployed site.** Open the deployed page, then audit the deployed peer:
   `<your-url>/peer/harbor_ledger`. The report must say conforming, and the CORS check must pass, because that read
   comes from the same origin. To prove cross-origin reads, open the site on a second host (for example a Netlify
   deploy) and audit the GitHub Pages URL from it.
4. **Check the public files** from a terminal on another machine:
   ```shell
   curl -sI https://<your-url>/agent-manifest.json | grep -i access-control
   ```
   It must show `access-control-allow-origin: *`.
5. **Record the video** with [DEMO.md](DEMO.md), upload it to YouTube as public, under two minutes.
6. **Take three screenshots** (report, consent dialog, model settings). Mask any key.

## Submission fields

**Project name**

```
AgentLint
```

**Tagline**

```
An agentic website that audits other agentic websites, in the visitor's browser.
```

**Repository URL**

```
https://github.com/gsid616-sketch/agentlint
```

**Website URL**

```
https://<your-deployed-site>/
```

**Video URL**

```
https://www.youtube.com/watch?v=<your-video-id>
```

**Text description**

```
AgentLint is an open agentic website whose job is to check other agentic websites.

It publishes its own agent network as a public JSON manifest and a resolved network file. The network has two agents:
desk, the front agent, and lint_auditor. The page runs them in the visitor's browser, with no server-side agent
runtime. You give it a URL, either a site base or a peer-network URL. desk passes the request to lint_auditor, which
calls the site's own registered action, website_audit_site. That action fetches the target site's public files from
the visitor's browser and checks them against the Worldwide Agentic Web MVP profile 0.2.

The checks are the parts a conforming agentic site needs: a public agent-manifest.json with name, front_man and hocon;
cross-origin reads, proven by the browser rather than claimed; an exact network-name match, or a clean refusal instead
of a different network; a public, fully resolved network definition; agents with descriptions and targets that
resolve; a published front agent; every agent reachable from it with no cycles; peer links that obey the publisher's
peer policy; and optional links.json and A2A Agent Card. Each check gets a pass, a fail or a warning with its reason. A
failed required check makes the verdict "not conforming".

The site includes a second, independent agentic website in peer/ (Harbor Ledger, sample data). When AgentLint runs on
one origin and the peer on another, the peer network is discovered by exact name, the visitor is asked for consent with
the origin and purpose named, and the peer graph then runs in the caller's browser using the caller's router. Its
manifest cannot change the router, it never receives the visitor's key, and private context is withheld. Errors fail
closed and are reported, not hidden. Execution is bounded by agent-call, depth, step and time budgets, and a repeated
identical call stops the loop.

The site works with no key: it ships a small scripted router so every check can be run by a judge with no account. Any
OpenAI-compatible router, including Mozilla Otari, can be added in the AI model settings panel; the key stays in the
browser and is sent only to that router.

AgentLint is also a reusable building block. Its src/ folder is a dependency-free browser SDK: manifest discovery,
network validation, an agent runtime with consent and budgets, an OpenAI-compatible router, and the conformance audit.
Another agentic website can import it and add a "is my site ready?" check, or use it to validate a peer before calling
it. The same audit runs offline in the repository (npm run check) and as 45 tests (npm test).

Why it fits the challenge: the open agentic web will grow only if publishers can check their own work and if visitors
can see what a site actually publishes. AgentLint makes conformance a two-second browser action, and it treats trust
honestly: a pass covers the published files and the graph, not the publisher's behaviour.
```

**Built with**

```
JavaScript, ES modules, HTML, CSS, JSON, Node.js (tests and dev server), Worldwide Agentic Web MVP Profile 0.2
```

**"Try it out" links**

```
Live site: https://<your-deployed-site>/
Source: https://github.com/gsid616-sketch/agentlint
```

**Optional: Mozilla Otari**

The default router hint is hosted Otari (`https://api.otari.ai/api/v1`, model `alibaba/qwen3.8-flash`), but the demo
does not call it by default. If you want the Otari credit, sign in at <https://otari.ai/>, add your account email to the
submission, and in one or two sentences describe a problem you met and how Otari could improve. Only do this if you
really tried it: the form asks for the email on your Otari account.

## Final checklist

- [ ] Public GitHub repo, MIT licence, README with run instructions
- [ ] Deployed static site with `Access-Control-Allow-Origin: *` on `agent-manifest.json` and the network file
- [ ] `npm test` passes (45 tests) and `npm run check` says `OK`
- [ ] Video under two minutes, public on YouTube, shows the browser and the report
- [ ] Three screenshots, no keys or personal data visible
- [ ] Description pasted, links added to the Devpost form
- [ ] Submitted before 11 January 2027, 16:00 UTC
