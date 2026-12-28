import { describe, expect, it } from 'vitest';
import { parseMateOneArtifactLink } from '../externalLink';

const SAMPLE_ID = '2g2ximxxykfjlhwe5pftmm3grq';

describe('parseMateOneArtifactLink', () => {
  it('parses loopback artifact URLs with and without version', () => {
    expect(parseMateOneArtifactLink(`http://127.0.0.1:8082/a/${SAMPLE_ID}/`)).toEqual({
      id: SAMPLE_ID,
    });
    expect(parseMateOneArtifactLink(`http://localhost:8082/a/${SAMPLE_ID}@3/`)).toEqual({
      id: SAMPLE_ID,
      version: 3,
    });
    expect(parseMateOneArtifactLink(`http://127.0.0.1:18082/a/${SAMPLE_ID}/index.html`)).toEqual({
      id: SAMPLE_ID,
    });
  });

  it('parses relative artifact paths and /artifacts?id= links', () => {
    expect(parseMateOneArtifactLink(`/a/${SAMPLE_ID}/`)).toEqual({ id: SAMPLE_ID });
    expect(parseMateOneArtifactLink(`/a/${SAMPLE_ID}@2/`)).toEqual({
      id: SAMPLE_ID,
      version: 2,
    });
    expect(parseMateOneArtifactLink(`/artifacts?id=${SAMPLE_ID}`)).toEqual({
      id: SAMPLE_ID,
    });
  });

  it('rejects external non-loopback domains and invalid IDs', () => {
    expect(parseMateOneArtifactLink(`https://example.com/a/${SAMPLE_ID}/`)).toBeNull();
    expect(parseMateOneArtifactLink('https://github.com/mateaix/mateone')).toBeNull();
    expect(parseMateOneArtifactLink('http://127.0.0.1:8082/a/not-valid-id/')).toBeNull();
    expect(parseMateOneArtifactLink('mailto:test@example.com')).toBeNull();
  });
});
