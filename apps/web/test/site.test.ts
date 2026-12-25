import { describe, expect, it } from 'vitest';
import { marketingMetadata, structuredData } from '../src/lib/site';

describe('marketingMetadata', () => {
  it('names one address per page, whatever server it runs on', () => {
    const page = { title: 'T', description: 'D' };
    expect(marketingMetadata({ path: '/', ...page }).alternates.canonical).toBe(
      'https://getkumpas.com',
    );
    expect(marketingMetadata({ path: '/pricing', ...page }).openGraph.url).toBe(
      'https://getkumpas.com/pricing',
    );
  });
});

describe('structuredData', () => {
  it('describes the site and a free offer, with no ratings', () => {
    const graph = (JSON.parse(structuredData('D')) as { '@graph': Record<string, unknown>[] })[
      '@graph'
    ];
    expect(graph.map((g) => g['@type'])).toEqual([
      'Organization',
      'WebSite',
      'SoftwareApplication',
    ]);
    expect(graph[2]?.['offers']).toMatchObject({ price: '0', priceCurrency: 'PHP' });
    expect(structuredData('D')).not.toContain('Rating');
  });

  it('cannot end the script element it is in', () => {
    expect(structuredData('</script><script>alert(1)')).not.toContain('<');
  });
});
