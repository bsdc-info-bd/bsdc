import { Code2, Maximize2, Minimize2, Play, RotateCcw } from 'lucide-react';
import { lazy, Suspense, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Seo } from '@/components/seo/Seo';
import {
  Alert,
  Button,
  Card,
  SectionHeading,
  SelectField,
  TextField,
  TextareaField,
} from '@/design-system';
import type { Sketch, SketchLanguage } from '@/lib/opportunities/opportunity-types';
import { ROUTES, SITE } from '@/lib/site';
import { selectIsSignedIn, useAuthStore } from '@/store/auth-store';

const LANGUAGES: SketchLanguage[] = ['javascript', 'typescript', 'html', 'css', 'sql'];

const STARTERS: Record<SketchLanguage, string> = {
  javascript: `const squares = [1, 2, 3, 4].map((n) => n * n);
console.log('squares', squares);`,
  typescript: `interface Member { name: string; city: string }\nconst m: Member = { name: 'BSDC', city: 'Sylhet' };\nconsole.log(m.name, '—', m.city);`,
  html: `<section style="font-family:sans-serif;padding:16px">\n  <h2>Hello BSDC!</h2>\n  <p>Sandboxed offline preview.</p>\n</section>`,
  css: `body { font-family: sans-serif; padding: 16px; }\n.pill { display: inline-block; padding: 8px 16px; border-radius: 999px; background: seagreen; color: white; font-weight: 700; }`,
  sql: `-- Practice SQL query (read-only sketch)\nSELECT id, title, created_at\nFROM posts\nWHERE status = 'published'\nORDER BY created_at DESC\nLIMIT 10;`,
};

const STARTER = STARTERS.javascript;
const PlaygroundSaveButton = lazy(() => import('@/components/playground/PlaygroundSaveButton'));
const PlaygroundSavedSketches = lazy(
  () => import('@/components/playground/PlaygroundSavedSketches'),
);

/**
 * The playground. Code runs inside an iframe sandboxed to allow-scripts only:
 * no same-origin access, no storage, no cookies, no way back into the host
 * page. Nothing is executed on a server.
 */
export default function PlaygroundPage() {
  const { t, i18n } = useTranslation();
  const isSignedIn = useAuthStore(selectIsSignedIn);

  const navigate = useNavigate();
  const isBn = i18n.language === 'bn';
  const [sketchId, setSketchId] = useState<string | undefined>(undefined);
  const [title, setTitle] = useState(t('playground.untitled'));
  const [sketchLanguage, setSketchLanguage] = useState<SketchLanguage>('javascript');
  const [code, setCode] = useState(STARTER);
  const [expandedOutput, setExpandedOutput] = useState(false);
  const [lastRunMs, setLastRunMs] = useState<number | null>(null);
  const runStartRef = useRef<number>(0);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [running, setRunning] = useState<{
    code: string;
    language: SketchLanguage;
    id: number;
  } | null>(null);

  function runSketch() {
    runStartRef.current = performance.now();
    setLastRunMs(null);
    setRunning((previous) => ({
      code,
      language: sketchLanguage,
      id: (previous?.id ?? 0) + 1,
    }));
  }

  function postAsSnippet() {
    const params = new URLSearchParams({
      kind: 'snippet',
      lang: sketchLanguage,
      title: title.trim() || t('playground.untitled'),
    });
    try {
      sessionStorage.setItem(
        'bsdc:playground:handoff',
        JSON.stringify({ code, language: sketchLanguage }),
      );
    } catch {
      // Storage may be unavailable in private windows; navigation still opens snippet mode.
    }
    void navigate(`${ROUTES.compose}?${params.toString()}`);
  }

  return (
    <>
      <Seo
        title={t('playground.metaTitle')}
        description={t('playground.metaDescription')}
        path={ROUTES.playground}
        jsonLd={[
          {
            '@type': 'WebApplication',
            name: t('playground.title'),
            description: t('playground.metaDescription'),
            url: `${SITE.url}${ROUTES.playground}`,
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'Any',
            offers: {
              '@type': 'Offer',
              price: '0',
              priceCurrency: 'BDT',
            },
            publisher: { '@id': `${SITE.url}/#organization` },
          },
        ]}
      />

      <div className="fab-container py-6 sm:py-10">
        <SectionHeading title={t('playground.title')} description={t('playground.description')} />

        <Alert tone="info" title={t('playground.sandboxTitle')} className="mt-4">
          <p>{t('playground.sandboxBody')}</p>
        </Alert>

        <div className={expandedOutput ? 'mt-4 grid gap-4' : 'mt-4 grid gap-4 lg:grid-cols-2'}>
          <Card>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                label={t('playground.sketchTitle')}
                value={title}
                maxLength={120}
                onChange={(event) => {
                  setTitle(event.target.value);
                }}
              />
              <SelectField
                label={t('playground.language')}
                value={sketchLanguage}
                onChange={(event) => {
                  const nextLang = event.target.value as SketchLanguage;
                  setSketchLanguage(nextLang);
                  if (Object.values(STARTERS).includes(code)) {
                    setCode(STARTERS[nextLang]);
                  }
                }}
                options={LANGUAGES.map((item) => ({
                  value: item,
                  label: t(`playground.languages.${item}`),
                }))}
              />
            </div>

            <div className="mt-3">
              <TextareaField
                label={t('playground.code')}
                rows={16}
                spellCheck={false}
                className="font-mono"
                value={code}
                maxLength={40000}
                counterMax={40000}
                onKeyDown={(event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                    event.preventDefault();
                    runSketch();
                  }
                }}
                onChange={(event) => {
                  setCode(event.target.value);
                }}
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={runSketch}>
                <Play size={16} />
                {t('playground.run')}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setCode(STARTERS[sketchLanguage]);
                  setRunning(null);
                  setLastRunMs(null);
                }}
              >
                <RotateCcw size={15} />
                {isBn ? 'রিসেট' : 'Reset'}
              </Button>
              <Button variant="outline" onClick={postAsSnippet}>
                <Code2 size={15} />
                {isBn ? 'স্নিপেট পোস্ট' : 'Post as Snippet'}
              </Button>
              {isSignedIn ? (
                <Suspense fallback={null}>
                  <PlaygroundSaveButton
                    id={sketchId}
                    title={title}
                    language={sketchLanguage}
                    code={code}
                    onSaved={(id) => setSketchId(id)}
                  />
                </Suspense>
              ) : (
                <p className="self-center text-xs text-muted">{t('playground.signInToSave')}</p>
              )}
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">{t('playground.output')}</h2>
                {lastRunMs !== null ? (
                  <span className="rounded bg-surface-2 px-1.5 py-0.5 text-2xs font-medium text-muted">
                    {lastRunMs} ms
                  </span>
                ) : null}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setExpandedOutput((prev) => !prev)}
                aria-label={expandedOutput ? 'Exit expanded output' : 'Expand output'}
              >
                {expandedOutput ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </Button>
            </div>
            {running === null ? (
              <p className="mt-3 text-sm text-muted">
                {t('playground.notRunYet')} (
                {isBn ? 'শর্টকাট: Ctrl/Cmd+Enter' : 'Shortcut: Ctrl/Cmd+Enter'})
              </p>
            ) : (
              <iframe
                title={t('playground.output')}
                sandbox="allow-scripts"
                ref={frameRef}
                key={running.id}
                src="/playground/runner"
                onLoad={() => {
                  frameRef.current?.contentWindow?.postMessage(
                    { type: 'bsdc-run', code: running.code, language: running.language },
                    '*',
                  );
                  if (runStartRef.current > 0) {
                    setLastRunMs(Math.max(1, Math.round(performance.now() - runStartRef.current)));
                  }
                }}
                className={
                  expandedOutput
                    ? 'mt-3 h-[34rem] w-full rounded-lg border border-border bg-surface'
                    : 'mt-3 h-96 w-full rounded-lg border border-border bg-surface'
                }
              />
            )}
          </Card>
        </div>

        {isSignedIn ? (
          <Suspense fallback={null}>
            <PlaygroundSavedSketches
              onSelect={(sketch: Sketch) => {
                setSketchId(sketch.id);
                setTitle(sketch.title);
                setSketchLanguage(sketch.language);
                setCode(sketch.code);
                setRunning(null);
              }}
            />
          </Suspense>
        ) : null}
      </div>
    </>
  );
}
