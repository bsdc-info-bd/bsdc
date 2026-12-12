import { useEffect, useMemo, useState } from 'react';
import { Seo } from '@/components/seo/Seo';
import { getSupabase } from '@/lib/supabase/client';

interface RestrictionDetails {
  notice?: unknown;
  reason?: unknown;
}

function readRestriction(): RestrictionDetails {
  try {
    const raw = sessionStorage.getItem('bsdc-access-restriction');
    if (!raw) return {};
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

/** A direct, accessible restriction notice; deliberately does not require auth or site assets. */
export default function AccessRestrictedPage() {
  const details = useMemo(readRestriction, []);
  const initialNotice = typeof details.notice === 'string' ? details.notice : '';
  const initialReason = typeof details.reason === 'string' ? details.reason : '';
  const [liveNotice, setLiveNotice] = useState(initialNotice);
  const [liveReason, setLiveReason] = useState(initialReason);

  useEffect(() => {
    if (initialNotice || initialReason) return;
    let active = true;
    void (async () => {
      try {
        const { data } = await getSupabase().rpc('my_security_access');
        const row = Array.isArray(data) ? data[0] : null;
        if (!active || !row || row.allowed) return;
        if (typeof row.legal_notice === 'string' && row.legal_notice) {
          setLiveNotice(row.legal_notice);
        }
        if (typeof row.reason === 'string' && row.reason) {
          setLiveReason(row.reason);
        }
      } catch {
        // Keep the generic static restriction notice when offline or unauthenticated.
      }
    })();
    return () => {
      active = false;
    };
  }, [initialNotice, initialReason]);

  const notice = liveNotice;
  const reason = liveReason;

  return (
    <>
      <Seo
        title="Access restricted"
        description="BSDC account access notice."
        path="/access-restricted"
        noindex
      />
      <main
        role="main"
        style={{
          minHeight: '100dvh',
          display: 'grid',
          placeItems: 'center',
          padding: '24px',
          background: 'var(--bsdc-danger)',
          color: 'var(--bsdc-on-danger)',

          fontFamily: 'system-ui, sans-serif',
        }}
      >
        <article
          style={{
            width: 'min(100%, 760px)',
            border: '1px solid color-mix(in srgb, var(--bsdc-on-danger) 44%, transparent)',
            borderRadius: 18,
            padding: 'clamp(24px, 5vw, 48px)',
            background: 'var(--bsdc-danger)',
            boxShadow: '0 24px 80px color-mix(in srgb, var(--bsdc-scrim) 80%, transparent)',
          }}
        >
          <p style={{ fontSize: '.82rem', fontWeight: 700, letterSpacing: '.12em' }}>
            BANGLADESH SOFTWARE DEVELOPMENT COMMUNITY
          </p>
          <h1 style={{ fontSize: 'clamp(2rem, 7vw, 3.5rem)', lineHeight: 1.08 }}>
            Access restricted
          </h1>
          <p>{notice || 'Access to BSDC has been restricted under the platform rules.'}</p>
          {reason ? (
            <p>
              <strong>Recorded reason:</strong> {reason}
            </p>
          ) : null}
          <p
            style={{
              borderTop: '1px solid color-mix(in srgb, var(--bsdc-on-danger) 33%, transparent)',
              paddingTop: 18,
              color: 'var(--bsdc-on-danger)',
            }}
          >
            This is a platform access notice, not a court judgment. If you believe this restriction
            is mistaken, contact BSDC support through an unblocked network and request a review.
          </p>
        </article>
      </main>
    </>
  );
}
