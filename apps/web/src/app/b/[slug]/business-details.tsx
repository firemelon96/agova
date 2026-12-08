import type { OrganizationProfile } from '@agova/validation';
import type { ReactNode } from 'react';
import {
  hasContactDetails,
  hasPolicies,
  linkSite,
  mailtoHref,
  safeHttpsUrl,
  telHref,
  whatsappHref,
} from '@/lib/business-profile';

// A business's public page settings, shown to guests (owner decision, 2026-12-08; ADR-0012).
// Everything is the business's own words and links, so the page says so, and links name their
// site, open in a new tab, and pass no referrer or endorsement (security review).

const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer nofollow ugc' } as const;
const linkClass = 'break-all underline underline-offset-4 hover:text-primary';

function ExternalLink({ url, label }: { url: URL; label: string }) {
  return (
    <a href={url.href} {...EXTERNAL} className={linkClass}>
      {label}
      <span className="text-muted-foreground"> · {linkSite(url)}</span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[9rem_1fr] sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

/** How to reach the business, where it is, and its links; nothing when none were given. */
export function BusinessContact({
  businessName,
  profile,
}: {
  businessName: string;
  profile: OrganizationProfile;
}) {
  if (!hasContactDetails(profile)) return null;
  const maps = safeHttpsUrl(profile.mapsUrl);
  const website = safeHttpsUrl(profile.websiteUrl);
  const facebook = safeHttpsUrl(profile.facebookUrl);
  const instagram = safeHttpsUrl(profile.instagramUrl);
  const whatsapp = profile.whatsappPhone ? whatsappHref(profile.whatsappPhone) : null;
  const mailto = profile.contactEmail ? mailtoHref(profile.contactEmail) : null;
  return (
    <section
      aria-labelledby="contact-heading"
      className="grid gap-3 rounded-lg border p-4"
      data-testid="business-contact"
    >
      <h2 id="contact-heading" className="text-lg font-semibold">
        Contact {businessName}
      </h2>
      <dl className="grid gap-3 text-sm">
        {profile.contactPhone && (
          <Row label="Phone">
            <a href={telHref(profile.contactPhone)} className={linkClass}>
              {profile.contactPhone}
            </a>
          </Row>
        )}
        {profile.contactEmail && (
          <Row label="Email">
            {mailto ? (
              <a href={mailto} className={linkClass}>
                {profile.contactEmail}
              </a>
            ) : (
              profile.contactEmail
            )}
          </Row>
        )}
        {profile.whatsappPhone && (
          <Row label="WhatsApp">
            {whatsapp ? (
              <a href={whatsapp} {...EXTERNAL} className={linkClass}>
                {profile.whatsappPhone}
                <span className="sr-only"> (opens WhatsApp in a new tab)</span>
              </a>
            ) : (
              profile.whatsappPhone
            )}
          </Row>
        )}
        {profile.viberPhone && <Row label="Viber">{profile.viberPhone}</Row>}
        {(profile.address || maps) && (
          <Row label="Location">
            <span className="grid gap-1">
              {profile.address && <span>{profile.address}</span>}
              {maps && <ExternalLink url={maps} label="Open in Google Maps" />}
            </span>
          </Row>
        )}
        {website && (
          <Row label="Website">
            <ExternalLink url={website} label="Website" />
          </Row>
        )}
        {facebook && (
          <Row label="Facebook">
            <ExternalLink url={facebook} label="Facebook page" />
          </Row>
        )}
        {instagram && (
          <Row label="Instagram">
            <ExternalLink url={instagram} label="Instagram" />
          </Row>
        )}
      </dl>
      <p className="text-xs text-muted-foreground">
        Contact details and links provided by {businessName}.
      </p>
    </section>
  );
}

/** The business's cancellation policy and what to bring; nothing when neither was written. */
export function BookingPolicies({ profile }: { profile: OrganizationProfile }) {
  if (!hasPolicies(profile)) return null;
  return (
    <section
      aria-labelledby="policies-heading"
      className="grid gap-3 rounded-lg border p-4"
      data-testid="booking-policies"
    >
      <h2 id="policies-heading" className="text-lg font-semibold">
        Before you go
      </h2>
      {profile.cancellationPolicy && (
        <div className="grid gap-1 text-sm">
          <h3 className="font-medium">Cancellation policy</h3>
          <p className="break-words whitespace-pre-line">{profile.cancellationPolicy}</p>
        </div>
      )}
      {profile.whatToBring && (
        <div className="grid gap-1 text-sm">
          <h3 className="font-medium">What to bring</h3>
          <p className="break-words whitespace-pre-line">{profile.whatToBring}</p>
        </div>
      )}
    </section>
  );
}
