/** The public site's address, for search engines and link previews. The same in every setup. */
export const SITE_URL = 'https://getkumpas.com';

const SHARE_IMAGE = {
  url: `${SITE_URL}/share-image.png`,
  width: 1200,
  height: 630,
  alt: 'Kumpas: online booking system for tour operators in Palawan',
};

/** The parts of a marketing page's metadata that search engines and link previews use. */
export function marketingMetadata(page: { path: string; title: string; description: string }) {
  const url = `${SITE_URL}${page.path === '/' ? '' : page.path}`;
  const { title, description } = page;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: 'website' as const,
      siteName: 'Kumpas',
      locale: 'en_PH',
      url,
      title,
      description,
      images: [SHARE_IMAGE],
    },
    twitter: { card: 'summary_large_image' as const, title, description, images: [SHARE_IMAGE] },
  };
}

/** What Kumpas is, for search engines (schema.org). No ratings: there are none to show. */
export function structuredData(description: string): string {
  const organization = { '@id': `${SITE_URL}/#organization` };
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        ...organization,
        name: 'Kumpas',
        url: SITE_URL,
        logo: `${SITE_URL}/apple-icon.png`,
        slogan: 'Business in Motion.',
      },
      { '@type': 'WebSite', name: 'Kumpas', url: SITE_URL, publisher: organization },
      {
        '@type': 'SoftwareApplication',
        name: 'Kumpas',
        url: SITE_URL,
        description,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        publisher: organization,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'PHP',
          description: 'Free for Palawan operators during the pilot',
        },
      },
    ],
    // Nothing in it can then end the script element.
  }).replaceAll('<', '\\u003c');
}
