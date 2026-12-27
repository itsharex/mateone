import { describe, expect, it } from 'vitest';
import { extractSshReviewTickets } from '../features/ssh/SshInlineChatReviewCard';

describe('extractSshReviewTickets', () => {
  it('extracts ticket from direct JSON ssh tool output', () => {
    const tickets = extractSshReviewTickets([
      {
        toolName: 'ssh_script_exec',
        outputPreview: JSON.stringify({
          status: 'review_required',
          reviewId: 'rev_0778902164ff',
          riskLevel: 'high',
          title: 'Stop nginx service',
          command: 'systemctl stop nginx',
          critiques: [{ id: 'c1' }, { id: 'c2' }],
        }),
      },
    ]);
    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({
      reviewId: 'rev_0778902164ff',
      riskLevel: 'high',
      title: 'Stop nginx service',
      command: 'systemctl stop nginx',
      critiqueCount: 2,
      status: 'pending_review',
    });
  });

  it('unwraps MCP nested text content and deduplicates by reviewId', () => {
    const wrapped = JSON.stringify({
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            status: 'review_required',
            review_id: 'rev_abcdef123456',
            risk_level: 'critical',
            command: 'rm -rf /tmp/x',
            blocked_by_policy: true,
          }),
        },
      ],
    });
    const tickets = extractSshReviewTickets([
      { name: 'ssh_batch_exec', output: wrapped },
      { name: 'ssh_review_propose', output: wrapped },
    ]);
    expect(tickets).toHaveLength(1);
    expect(tickets[0].reviewId).toBe('rev_abcdef123456');
    expect(tickets[0].riskLevel).toBe('critical');
    expect(tickets[0].blockedByPolicy).toBe(true);
  });

  it('falls back to regex for truncated preview payloads and ignores non-SSH outputs', () => {
    const truncated = '{"status":"review_required","reviewId":"rev_trunc1234","riskLevel":"high","title":"Restart web","command":"systemctl restart web...';
    const tickets = extractSshReviewTickets([
      { name: 'read_file', outputPreview: 'plain file content without ticket' },
      { name: 'ssh_service_manage', outputPreview: truncated },
    ]);
    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({
      reviewId: 'rev_trunc1234',
      riskLevel: 'high',
      title: 'Restart web',
    });
  });
});
