import { marked } from 'marked';
import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
  type ReactElement,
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
import {
  BILLBOARD_ALLOWED_MARKUP,
  BILLBOARD_PLACEMENTS,
  EMPTY_BILLBOARD,
  draftFromRow,
  draftPayload,
  hasUnsafeBillboardUrlCharacters,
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

const SAFE_CSS =
  /^(color|background-color|border-color|border-radius|font-size|font-weight|line-height|letter-spacing|text-align|text-decoration|margin|margin-top|margin-right|margin-bottom|margin-left|padding|padding-top|padding-right|padding-bottom|padding-left|width|max-width|display|gap)$/i;

function safeUrl(value: string, image = false): string | undefined {
  const clean = value.trim();
  if (!clean || hasUnsafeBillboardUrlCharacters(clean)) return undefined;
  if (!image && clean.startsWith('/') && !clean.startsWith('//')) return clean;
  return /^https:\/\//i.test(clean) ? clean : undefined;
}

function safeStyle(value: string): Record<string, string> | undefined {
  const declarations: Record<string, string> = {};
  for (const part of value.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 1) continue;
    const property = part.slice(0, colon).trim().toLowerCase();
    const raw = part.slice(colon + 1).trim();
    if (!SAFE_CSS.test(property) || /url\s*\(|expression\s*\(|javascript\s*:|@import/i.test(raw))
      continue;
    if (!/^[a-z0-9 .%#(),-]+$/i.test(raw)) continue;
    const reactProperty = property.replace(/-([a-z])/g, (_, letter: string) =>
      letter.toUpperCase(),
    );
    declarations[reactProperty] = raw;
  }
  return Object.keys(declarations).length > 0 ? declarations : undefined;
}

/** Render an allowlisted subset as React nodes; no author HTML is injected. */
function SafeMarkup({ html }: { html: string }): ReactNode {
  const root = useMemo(() => {
    if (typeof DOMParser === 'undefined' || !html) return null;
    return new DOMParser().parseFromString(html, 'text/html').body;
  }, [html]);
  if (!root) return null;

  const render = (node: ChildNode, key: string): ReactNode => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (
      ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'link', 'meta'].includes(
        tag,
      )
    )
      return null;
    const children = [...element.childNodes].map((child, index) =>
      render(child, `${key}-${index}`),
    );
    if (!BILLBOARD_ALLOWED_MARKUP.has(tag)) return <>{children}</>;
    const props: Record<string, unknown> = { key };
    if (tag === 'a') {
      const href = safeUrl(element.getAttribute('href') ?? '');
      if (href)
        Object.assign(props, {
          href,
          target: href.startsWith('/') ? undefined : '_blank',
          rel: 'nofollow noopener noreferrer',
        });
    }
    if (tag === 'img') {
      const src = safeUrl(element.getAttribute('src') ?? '', true);
      if (src)
        Object.assign(props, { src, alt: element.getAttribute('alt') ?? '', loading: 'lazy' });
    }
    const style = safeStyle(element.getAttribute('style') ?? '');
    if (style) props.style = style;
    return createElement(tag, props, children);
  };
  return <>{[...root.childNodes].map((node, index) => render(node, `markup-${index}`))}</>;
}

/** Markdown is parsed first, then passed through the same safe React renderer. */
function MarkdownPreview({ markdown }: { markdown: string }): ReactNode {
  const html = useMemo(() => marked.parse(markdown, { async: false }) as string, [markdown]);
  return <SafeMarkup html={html} />;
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
          Safe subset only · no scripts, event handlers or unsafe URLs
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
          {draft.dismissible ? <span aria-label="Dismiss preview">×</span> : null}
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
            {draft.bodyHtml ? <SafeMarkup html={draft.bodyHtml} /> : null}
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
    // realtime table: readers cannot subscribe to private event rows.
    const timer = window.setInterval(reload, 15_000);
    return () => window.clearInterval(timer);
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
          authoring UI. Markdown and the sanitized HTML/CSS subset are the only authoring formats.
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
                  hint="Safe Markdown; raw HTML is sanitized to the allowed subset."
                />
                <TextArea
                  label="Custom HTML (optional)"
                  rows={4}
                  value={draft.bodyHtml}
                  onChange={(event) => update('bodyHtml', event.target.value)}
                  hint="Allowlisted tags and layout-safe CSS only. Scripts, frames, handlers and unsafe URLs are rejected."
                />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <Field
                    label="Image URL (HTTPS)"
                    value={draft.imageUrl}
                    onChange={(event) => update('imageUrl', event.target.value)}
                  />
                  <Field
                    label="Image alt text"
                    value={draft.imageAlt}
                    onChange={(event) => update('imageAlt', event.target.value)}
                  />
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
                <label className="kit-row">
                  <input
                    type="checkbox"
                    checked={draft.dismissible}
                    onChange={(event) => update('dismissible', event.target.checked)}
                  />{' '}
                  Allow dismissal with remembered state
                </label>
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
