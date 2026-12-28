import { marked } from 'marked';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  Badge,
  Banner,
  Button,
  Card,
  Field,
  Loading,
  Select,
  Table,
  TextArea,
  callRpc,
  listRpc,
  messageOf,
  useAsync,
  useCorporateEnv,
  useToast,
} from '@kit';
import { safeUrl } from './safe-markup';
import { BillboardImageField } from './BillboardImageField';
import { activateBillboardScripts, prepareTrustedBillboardHtml } from './trusted-creative';
import {
  BILLBOARD_PLACEMENTS,
  EMPTY_BILLBOARD,
  draftFromRow,
  draftPayload,
  validateBillboardDraft,
  type BillboardAdminRow,
  type BillboardDraft,
  type BillboardMetricRow,
  type BillboardPlacement,
  type BillboardTemplate,
} from './billboards';

const PLACEMENT_LABELS: Record<BillboardPlacement, string> = {
  sidebar_left_1: 'Left sidebar · slot 1',
  sidebar_right_1: 'Right sidebar · top',
  sidebar_right_2: 'Right sidebar · second',
  feed_first: 'Feed · first / top',
  feed_second: 'Feed · middle / second',
  post_comments_top: 'Post · above comments',
  post_footer: 'Post · article footer',
  mobile_pull: 'Mobile · pull banner',
  mobile_popup: 'Mobile · popup banner',
  mobile_slide: 'Mobile · slide banner',
};

/** Markdown is parsed and rendered exactly as the readers render it: trusted. */
function MarkdownPreview({ markdown }: { markdown: string }): ReactNode {
  const html = useMemo(() => marked.parse(markdown, { async: false }) as string, [markdown]);
  return <TrustedHtml html={html} />;
}

/**
 * Trusted staff creative, rendered exactly as readers see it: raw HTML5 with
 * inline styles, `<style>`, `<svg>`, responsive `<iframe>` embeds, arbitrary
 * HTTPS images — and `<script>` nodes activated once on mount by the same
 * wrapper the main site uses. Nothing is sanitized here; the role-gated
 * `admin_billboard_upsert` RPC is the trust boundary.
 */
function TrustedHtml({ html }: { html: string }): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  const trusted = useMemo(() => prepareTrustedBillboardHtml(html), [html]);
  useEffect(() => {
    activateBillboardScripts(ref.current);
  }, [trusted]);
  return <div ref={ref} dangerouslySetInnerHTML={{ __html: trusted }} />;
}

function Preview({
  draft,
  mode,
}: {
  draft: BillboardDraft;
  mode: 'desktop' | 'mobile';
}): ReactElement {
  const image = safeUrl(draft.imageUrl, true);
  const href = safeUrl(draft.ctaUrl);
  return (
    <div className="kit-stack">
      <div className="kit-row">
        <Badge tone={mode === 'desktop' ? 'ok' : 'neutral'}>
          {mode === 'desktop' ? 'Desktop preview' : 'Mobile preview'}
        </Badge>
        <span className="kit-small">
          Trusted staff creative · rendered exactly as readers see it, scripts included
        </span>
      </div>
      <div
        className="billboard-preview"
        style={{
          width: '100%',
          maxWidth: mode === 'mobile' ? 360 : 700,
          margin: '0 auto',
          padding: 16,
          border: '1px solid #E5E5E5',
          borderRadius: 8,
          background: '#FFFFFF',
          color: '#111111',
          ...(draft.accentColor && /^#[0-9a-f]{6}$/i.test(draft.accentColor)
            ? { borderColor: draft.accentColor }
            : {}),
        }}
        data-template={draft.template}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
          <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase' }}>
            {draft.badgeLabel || 'Announcement'}
          </span>
        </div>
        {image && draft.template !== 'inline' ? (
          <img
            src={image}
            alt={draft.imageAlt || 'Billboard preview'}
            style={{
              width: '100%',
              aspectRatio: draft.template === 'hero' ? '1000 / 420' : '16 / 9',
              objectFit: 'cover',
              borderRadius: 8,
              marginBottom: 12,
            }}
          />
        ) : null}
        <div style={{ display: draft.template === 'inline' && image ? 'flex' : 'block', gap: 12 }}>
          {image && draft.template === 'inline' ? (
            <img
              src={image}
              alt=""
              style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 8 }}
            />
          ) : null}
          <div style={{ minWidth: 0, flex: 1 }}>
            {draft.bodyMarkdown ? (
              <div style={{ fontSize: 14, lineHeight: 1.5 }}>
                <MarkdownPreview markdown={draft.bodyMarkdown} />
              </div>
            ) : null}
            {draft.bodyHtml ? <TrustedHtml html={draft.bodyHtml} /> : null}
            {href ? (
              <a
                href={href}
                target={href.startsWith('/') ? undefined : '_blank'}
                rel="nofollow noopener noreferrer"
                style={{
                  display: 'inline-block',
                  marginTop: 12,
                  color: '#15803d',
                  fontWeight: 700,
                }}
              >
                {draft.ctaLabel || 'Learn more'} ↗
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export function Billboards(): ReactElement {
  const env = useCorporateEnv();
  const { success, error: toastError } = useToast();
  const [version, setVersion] = useState(0);
  const [draft, setDraft] = useState<BillboardDraft>({ ...EMPTY_BILLBOARD });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  useEffect(() => {
    // Metrics are intentionally polled rather than exposed through a public
    // realtime table: readers cannot subscribe to private event rows. The poll
    // is slow, gated on the tab actually being visible, and — because useAsync
    // keeps the previous answer on screen — it never resets the editor or the
    // inventory table while it runs.
    const tick = (): void => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') reload();
    };
    const timer = window.setInterval(tick, 60_000);
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') reload();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [reload]);
  const load = useCallback(async () => {
    const [rows, metrics] = await Promise.all([
      listRpc<BillboardAdminRow>(env, 'admin_billboard_list', { p_limit: 200 }),
      listRpc<BillboardMetricRow>(env, 'admin_billboard_metrics'),
    ]);
    return { rows, metrics };
  }, [env, version]);
  const { state, reload: refresh } = useAsync(load, [env, version]);
  const rows = state.status === 'ready' ? state.data.rows : [];
  const metrics = state.status === 'ready' ? state.data.metrics : [];
  const metricById = useMemo(
    () => new Map(metrics.map((metric) => [metric.id, metric])),
    [metrics],
  );

  const update = <K extends keyof BillboardDraft>(key: K, value: BillboardDraft[K]): void => {
    setDraft((current) => ({ ...current, [key]: value }));
    setFormError('');
  };
  const edit = (row: BillboardAdminRow): void => {
    setSelectedId(row.id);
    setDraft(draftFromRow(row));
    setFormError('');
  };
  const save = async (): Promise<void> => {
    const problems = validateBillboardDraft(draft);
    if (problems.length > 0) {
      setFormError(problems.join(' '));
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const id = await callRpc<string>(env, 'admin_billboard_upsert', {
        p_id: selectedId,
        p_data: draftPayload(draft),
      });
      setSelectedId(id);
      success('Billboard draft saved. Review and publish it when it is ready.');
      reload();
    } catch (error) {
      setFormError(messageOf(error));
      toastError(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  // One action for the common case: persist the edit AND (re)publish it, so a
  // change to a live unit reflects immediately instead of silently sitting as
  // an unapproved draft after the edit reset its published state.
  const saveAndPublish = async (): Promise<void> => {
    const problems = validateBillboardDraft(draft);
    if (problems.length > 0) {
      setFormError(problems.join(' '));
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const id = await callRpc<string>(env, 'admin_billboard_upsert', {
        p_id: selectedId,
        p_data: draftPayload(draft),
      });
      setSelectedId(id);
      await callRpc(env, 'admin_billboard_review', {
        p_id: id,
        p_approved: true,
        p_published: true,
      });
      success('Billboard saved and live.');
      reload();
    } catch (error) {
      setFormError(messageOf(error));
      toastError(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const review = async (approved: boolean, published: boolean): Promise<void> => {
    if (!selectedId) return;
    setBusy(true);
    try {
      await callRpc(env, 'admin_billboard_review', {
        p_id: selectedId,
        p_approved: approved,
        p_published: published,
      });
      success(
        published
          ? 'Billboard approved and published.'
          : approved
            ? 'Billboard approved.'
            : 'Billboard unpublished.',
      );
      reload();
    } catch (error) {
      setFormError(messageOf(error));
      toastError(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (): Promise<void> => {
    if (!selectedId || !window.confirm('Delete this billboard and its event history?')) return;
    setBusy(true);
    try {
      await callRpc(env, 'admin_billboard_delete', { p_id: selectedId });
      setSelectedId(null);
      setDraft({ ...EMPTY_BILLBOARD });
      success('Billboard deleted.');
      reload();
    } catch (error) {
      setFormError(messageOf(error));
      toastError(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="kit-stack">
      <Banner tone="neutral" title="Native billboards, separate from paid campaigns">
        <p className="kit-small">
          Create and approve house placements here. Android consumes these placements; it has no
          authoring UI. Markdown and raw HTML5 (styles, scripts, SVG, iframe embeds) are trusted
          staff formats — the role-gated upsert RPC is the trust boundary.
        </p>
      </Banner>
      {state.status === 'loading' ? (
        <Loading label="Loading billboard inventory and metrics." />
      ) : null}
      {state.status === 'error' ? (
        <Banner tone="bad" title="Billboards could not be loaded">
          <p className="kit-small">{state.message}</p>
        </Banner>
      ) : null}
      {state.status === 'ready' ? (
        <>
          <Card
            title="Billboard inventory"
            description="Live metrics refresh with each reload. Impressions require viewport verification; clicks and dismissals are asynchronous."
          >
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
              <Button
                size="small"
                onClick={() => {
                  setSelectedId(null);
                  setDraft({ ...EMPTY_BILLBOARD });
                  setFormError('');
                }}
              >
                New billboard
              </Button>
              <Button size="small" variant="quiet" onClick={refresh}>
                Refresh metrics
              </Button>
            </div>
            <Table
              caption="Native billboard inventory"
              head={['Billboard', 'Placement', 'Status', 'Impressions', 'Clicks', 'CTR', 'Action']}
            >
              {rows.map((row) => {
                const metric = metricById.get(row.id);
                return (
                  <tr key={row.id}>
                    <th scope="row">{row.internal_name}</th>
                    <td>{PLACEMENT_LABELS[row.placement]}</td>
                    <td>
                      <Badge
                        tone={
                          metric?.status === 'active'
                            ? 'ok'
                            : metric?.status === 'scheduled'
                              ? 'warn'
                              : 'neutral'
                        }
                      >
                        {metric?.status ?? 'draft'}
                      </Badge>
                    </td>
                    <td>{metric?.impressions ?? 0}</td>
                    <td>{metric?.clicks ?? 0}</td>
                    <td>{metric?.ctr ?? 0}%</td>
                    <td>
                      <Button size="small" variant="quiet" onClick={() => edit(row)}>
                        Edit
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </Table>
          </Card>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
              gap: 16,
              alignItems: 'start',
            }}
          >
            <Card
              title={selectedId ? 'Edit billboard' : 'Create billboard'}
              description="Saving creates or updates a draft. Approval and publication are separate actions."
            >
              <div className="kit-stack">
                <Field
                  label="Internal name"
                  value={draft.internalName}
                  onChange={(event) => update('internalName', event.target.value)}
                />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <Select
                    label="Placement"
                    value={draft.placement}
                    onChange={(event) =>
                      update('placement', event.target.value as BillboardPlacement)
                    }
                    options={BILLBOARD_PLACEMENTS.map((placement) => ({
                      value: placement,
                      label: PLACEMENT_LABELS[placement],
                    }))}
                  />
                  <Select
                    label="Template"
                    value={draft.template}
                    onChange={(event) =>
                      update('template', event.target.value as BillboardTemplate)
                    }
                    options={[
                      { value: 'plain', label: 'Plain Card' },
                      { value: 'hero', label: 'Hero Banner' },
                      { value: 'inline', label: 'Inline / Minimal' },
                    ]}
                  />
                  <Select
                    label="Badge"
                    value={draft.badgeLabel}
                    onChange={(event) =>
                      update('badgeLabel', event.target.value as BillboardDraft['badgeLabel'])
                    }
                    options={[
                      { value: 'Announcement', label: 'Announcement' },
                      { value: 'Sponsored', label: 'Sponsored' },
                      { value: '', label: 'None' },
                    ]}
                  />
                  <Select
                    label="Audience"
                    value={draft.displayTo}
                    onChange={(event) =>
                      update('displayTo', event.target.value as BillboardDraft['displayTo'])
                    }
                    options={[
                      { value: 'all', label: 'Everyone' },
                      { value: 'member', label: 'Signed-in members' },
                      { value: 'guest', label: 'Guests' },
                    ]}
                  />
                  <Select
                    label="Audience segment"
                    value={draft.audienceSegment}
                    onChange={(event) =>
                      update(
                        'audienceSegment',
                        event.target.value as BillboardDraft['audienceSegment'],
                      )
                    }
                    options={[
                      { value: 'all', label: 'All' },
                      { value: 'new', label: 'New members' },
                      { value: 'lurker', label: 'Lurkers' },
                      { value: 'trusted', label: 'Trusted members' },
                    ]}
                  />
                  <Field
                    label="Accent colour"
                    placeholder="#15803d"
                    value={draft.accentColor}
                    onChange={(event) => update('accentColor', event.target.value)}
                  />
                </div>
                <TextArea
                  label="Markdown body"
                  rows={5}
                  value={draft.bodyMarkdown}
                  onChange={(event) => update('bodyMarkdown', event.target.value)}
                  hint="Trusted Markdown — rendered exactly as readers see it."
                />
                <TextArea
                  label="Custom HTML (optional)"
                  rows={4}
                  value={draft.bodyHtml}
                  onChange={(event) => update('bodyHtml', event.target.value)}
                  hint="Raw HTML5 — styles, scripts, SVG, iframe embeds and handlers execute exactly as written."
                />
                <BillboardImageField
                  imageUrl={draft.imageUrl}
                  imageAlt={draft.imageAlt}
                  onChange={(next) => {
                    setDraft((current) => ({
                      ...current,
                      imageUrl: next.imageUrl,
                      imageAlt: next.imageAlt,
                    }));
                    setFormError('');
                  }}
                />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <Field
                    label="CTA label"
                    value={draft.ctaLabel}
                    onChange={(event) => update('ctaLabel', event.target.value)}
                  />
                  <Field
                    label="CTA URL"
                    placeholder="https://… or /path"
                    value={draft.ctaUrl}
                    onChange={(event) => update('ctaUrl', event.target.value)}
                  />
                  <Field
                    label="Target tags (comma separated)"
                    value={draft.targetTags}
                    onChange={(event) => update('targetTags', event.target.value)}
                  />
                  <Field
                    label="Excluded paths (comma separated)"
                    value={draft.excludedPaths}
                    onChange={(event) => update('excludedPaths', event.target.value)}
                  />
                  <Field
                    label="Rotation weight (1–10)"
                    type="number"
                    min={1}
                    max={10}
                    value={draft.priorityWeight}
                    onChange={(event) => update('priorityWeight', Number(event.target.value))}
                  />
                  <Field
                    label="Daily frequency cap (1–20)"
                    type="number"
                    min={1}
                    max={20}
                    value={draft.freqCapDaily}
                    onChange={(event) => update('freqCapDaily', Number(event.target.value))}
                  />
                  <Field
                    label="Starts at"
                    type="datetime-local"
                    value={draft.startsAt}
                    onChange={(event) => update('startsAt', event.target.value)}
                  />
                  <Field
                    label="Ends at"
                    type="datetime-local"
                    value={draft.endsAt}
                    onChange={(event) => update('endsAt', event.target.value)}
                  />
                </div>
                <fieldset>
                  <legend className="kit-small">Platforms</legend>
                  <label className="kit-row">
                    <input
                      type="checkbox"
                      checked={draft.targetPlatforms.includes('web')}
                      onChange={(event) =>
                        update(
                          'targetPlatforms',
                          event.target.checked
                            ? [...draft.targetPlatforms, 'web']
                            : draft.targetPlatforms.filter((item) => item !== 'web'),
                        )
                      }
                    />{' '}
                    Web
                  </label>
                  <label className="kit-row">
                    <input
                      type="checkbox"
                      checked={draft.targetPlatforms.includes('android')}
                      onChange={(event) =>
                        update(
                          'targetPlatforms',
                          event.target.checked
                            ? [...draft.targetPlatforms, 'android']
                            : draft.targetPlatforms.filter((item) => item !== 'android'),
                        )
                      }
                    />{' '}
                    Android
                  </label>
                </fieldset>
                {formError ? (
                  <Banner tone="bad" title="Could not save">
                    <p className="kit-small">{formError}</p>
                  </Banner>
                ) : null}
                <div className="kit-row">
                  <Button
                    disabled={busy}
                    onClick={() => {
                      void save();
                    }}
                  >
                    {busy ? 'Saving…' : 'Save draft'}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      void saveAndPublish();
                    }}
                  >
                    {busy ? 'Working…' : 'Save & publish live'}
                  </Button>
                  {selectedId ? (
                    <>
                      <Button
                        variant="quiet"
                        disabled={busy}
                        onClick={() => {
                          void review(true, false);
                        }}
                      >
                        Approve
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() => {
                          void review(true, true);
                        }}
                      >
                        Approve & publish
                      </Button>
                      <Button
                        variant="quiet"
                        disabled={busy}
                        onClick={() => {
                          void review(false, false);
                        }}
                      >
                        Unpublish
                      </Button>
                      <Button
                        variant="danger"
                        disabled={busy}
                        onClick={() => {
                          void remove();
                        }}
                      >
                        Delete
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            </Card>
            <Card
              title="Live preview"
              description="The same Plain Card, Hero Banner and Inline/Minimal templates used by the readers."
            >
              <div className="kit-row" style={{ marginBottom: 12 }}>
                <Button
                  size="small"
                  variant={previewMode === 'desktop' ? 'primary' : 'quiet'}
                  onClick={() => setPreviewMode('desktop')}
                >
                  Desktop
                </Button>
                <Button
                  size="small"
                  variant={previewMode === 'mobile' ? 'primary' : 'quiet'}
                  onClick={() => setPreviewMode('mobile')}
                >
                  Mobile
                </Button>
              </div>
              <Preview draft={draft} mode={previewMode} />
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
