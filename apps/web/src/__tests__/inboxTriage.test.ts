import { describe, expect, it } from 'vitest';
import bubbleSrc from '../features/inbox/InboxMessageBubble.tsx?raw';
import inboxSrc from '../features/inbox/InboxWorkspaceView.tsx?raw';
import workspaceIdeSrc from '../features/workspace/WorkspaceIdeView.tsx?raw';
import { parseUserDisplayParts } from '../features/workspace/workspaceTypes';

describe('task inbox triage & workspace open regression', () => {
  it('guards newChatNonce against wiping initialSessionId on WorkspaceIdeView remount', () => {
    expect(workspaceIdeSrc).toContain('lastHandledNewChatNonceRef');
    expect(workspaceIdeSrc).toContain('newChatNonce !== lastHandledNewChatNonceRef.current');
  });

  it('uses InboxMessageBubble, outcome snippets, and sidebar sync events in InboxWorkspaceView', () => {
    expect(bubbleSrc).toContain('parseUserDisplayParts');
    expect(inboxSrc).toContain('InboxMessageBubble');
    expect(inboxSrc).toContain('readSessionOutcomeSnippets');
    expect(inboxSrc).toContain('mateone:sessions-updated');
    expect(inboxSrc).toContain('scrollToLatestMessage');
  });

  it('parses 117-line pasted-text payloads without leaking raw XML into bodyText', () => {
    const lines = Array.from({ length: 117 }, (_, i) => `Analyzed file_${i}.java:L1-100`).join('\n');
    const raw = `<pasted-text label="Pasted text #1" lines="117">\n${lines}\n</pasted-text>`;
    const parsed = parseUserDisplayParts(raw);

    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.attachments[0].kind).toBe('pasted-text');
    expect(parsed.attachments[0].label).toBe('Pasted text #1');
    expect(parsed.attachments[0].lineCount).toBe(117);
    expect(parsed.bodyText).not.toContain('<pasted-text');
  });
});
