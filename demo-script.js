// The scripted model behind the no-key demo. It is data for the runtime's
// generic ScriptedRouter, not part of the SDK: the decisions below describe what
// this particular site's agents should do.

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/i;

function firstUrl(text) {
  const match = String(text ?? '').match(URL_PATTERN);
  return match ? match[0].replace(/[.,;:]+$/, '') : null;
}

export function createDemoScript() {
  return {
    pick({ agent, userText, capabilities }) {
      const url = firstUrl(userText);

      if (agent === 'desk') {
        // A question about the sample peer site: let the desk call it. This is
        // the cross-origin, consent-gated path.
        if (/harbor|ledger|ferry|tide|sailing|north quay/i.test(userText) && !url) {
          const peer = capabilities.find((capability) => capability.kind === 'peer');
          if (peer) return { name: peer.name, arguments: { request: userText } };
        }
        if (url) {
          const auditor = capabilities.find(
            (capability) => capability.kind === 'local' && capability.name === 'lint_auditor',
          );
          if (auditor) return { name: auditor.name, arguments: { request: userText } };
        }
        return null;
      }

      if (agent === 'lint_auditor') {
        const action = capabilities.find(
          (capability) => capability.kind === 'action' && capability.action === 'audit_site',
        );
        if (url && action) return { name: action.name, arguments: { url } };
        return null;
      }

      if (agent === 'ledger_desk') {
        const helper = capabilities.find((capability) => capability.kind === 'local');
        if (helper) return { name: helper.name, arguments: { request: userText } };
        return null;
      }

      return null;
    },

    replies: {
      desk({ userText }) {
        if (!userText.trim()) {
          return 'Send me an address to check. For example: "Audit https://example.com/agents/transit".';
        }
        return [
          'I need the address of an agentic website to check, or of one of its published networks.',
          '',
          'The address forms I accept:',
          '- A site base: `https://example.com/agents/`',
          '- A peer-network URL: `https://example.com/agents/transit`',
          '',
          'I then fetch the public files and report each check. Nothing leaves this tab except those reads.',
        ].join('\n');
      },

      lint_auditor() {
        return 'I audit one address at a time. Send the URL again, and I will run the checks in this browser.';
      },

      fare_helper({ userText }) {
        const text = String(userText).toLowerCase();
        const lines = [];
        if (/bicycle|bike|cycl/.test(text)) {
          lines.push('A bicycle costs 1.50 on the Harbor Point ferry. Two bicycles fit on each sailing.');
        }
        if (/wheelchair|access|step|disabled|mobility/.test(text)) {
          lines.push(
            'Boarding is step-free at Harbor Point and North Quay. South Pier has steps only. Every sailing has two wheelchair spaces, first come, first served.',
          );
        }
        if (/sunday|saturday|weekend/.test(text)) {
          lines.push('Weekend departures from Harbor Point: 08:00, 10:30, 13:00, 17:15, 20:00. No Sunday service after 20:00.');
        }
        if (/fare|price|cost|ticket|child|dog|return|single/.test(text) || lines.length === 0) {
          lines.push(
            'Fares: adult single 4.50, adult return 7.00, child (under 12) single 2.25, bicycle 1.50, dog 1.00. Under-5s go free. Card payment only on board.',
          );
        }
        if (/first|early|morning|depart|time|timetable|weekday|next/.test(text)) {
          lines.push(
            'Weekday departures from Harbor Point: 06:40, 08:10, 11:30, 15:00, 18:20, 21:40. The crossing takes 25 minutes to North Quay.',
          );
        }
        lines.push('This is sample data from the Harbor Ledger demo site.');
        return lines.join('\n');
      },

      ledger_desk() {
        return 'The Harbor Ledger answers ferry questions about departures, fares and access at Harbor Point. This is demo data.';
      },
    },
  };
}
