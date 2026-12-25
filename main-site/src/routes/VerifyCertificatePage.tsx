import {
  BadgeCheck,
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  History,
  QrCode,
  SearchCheck,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Seo } from '@/components/seo/Seo';
import { QrScannerPanel } from '@/components/trust/QrScannerPanel';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  HolographicBadge3D,
  PageSkeleton,
  SectionHeading,
  TextField,
} from '@/design-system';
import { useCertificateVerification } from '@/hooks/use-learning';
import { formatAbsoluteDate } from '@/lib/format';
import { isCertificateCode, normaliseCertificateCode } from '@/lib/learning/learning-types';
import { certificatePath, coursePath, ROUTES, SITE } from '@/lib/site';
import { dataErrorKey } from '@/lib/supabase/errors';
import {
  computeLocalPdfSha256,
  docKindLabel,
  extractVerificationTarget,
  formatDocCode,
  isLegacyCertificateCode,
  matchesSha256Hex,
  MAX_VERIFY_PDF_BYTES,
  normaliseDocCode,
  normaliseReportReceiptId,
  parseDocCode,
  parseVerificationQuery,
  wasOcrRepaired,
} from '@/lib/trust/doc-code';
import {
  clearVerificationHistory,
  listVerificationHistory,
  verifyPerformanceReportReceipt,
  verifyTrustCode,
  type TrustVerificationResult,
  type VerificationHistoryEntry,
  type VerifiedPerformanceReport,
} from '@/lib/trust/trust-repository';

type HubTab = 'code' | 'qr' | 'pdf' | 'history';
type PdfCheckState = 'idle' | 'hashing' | 'match' | 'mismatch' | 'error';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function downloadVerificationCardSvg(
  code: string,
  subject: string,
  issuer: string,
  kindText: string,
  verifyUrl: string,
): void {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="760" height="320" viewBox="0 0 760 320">',
    '<rect width="760" height="320" rx="24" fill="currentColor" opacity="0.06"/>',
    '<rect x="12" y="12" width="736" height="296" rx="18" fill="none" stroke="currentColor" stroke-width="2"/>',
    '<text x="40" y="64" font-family="system-ui, sans-serif" font-size="14" font-weight="700" letter-spacing="2">BSDC VERIFIED CREDENTIAL RECEIPT</text>',
    `<text x="40" y="114" font-family="system-ui, sans-serif" font-size="28" font-weight="800">${escapeXml(subject || 'Verified Document')}</text>`,
    `<text x="40" y="152" font-family="ui-monospace, monospace" font-size="20" font-weight="700">${escapeXml(code)}</text>`,
    `<text x="40" y="190" font-family="system-ui, sans-serif" font-size="15">Kind: ${escapeXml(kindText)} · Issuer: ${escapeXml(issuer || 'BSDC')}</text>`,
    `<text x="40" y="232" font-family="ui-monospace, monospace" font-size="12">${escapeXml(verifyUrl)}</text>`,
    `<text x="40" y="276" font-family="system-ui, sans-serif" font-size="12">Checked ${escapeXml(new Date().toISOString().slice(0, 10))} · Re-verify live at ${escapeXml(SITE.url)}/verify</text>`,
    '</svg>',
  ].join('');
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `${code.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-verified.svg`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/**
 * Unified Trust & Verification Hub (`/verify` and `/verify/:code`).
 * Merges `vf-site` + Android `:feature:verify` capabilities directly inside
 * `main-site` while preserving legacy course certificate links:
 * - Tab 1: Code Verification (`verify_code` + `verify_certificate` fallback + `O->4`/`I->8` OCR hint + 3D holographic shield)
 * - Tab 2: Live Camera & Image QR Scanner (`BarcodeDetector`)
 * - Tab 3: Local Web Crypto PDF SHA-256 Verifier (`verify_performance_report`, zero upload)
 * - Tab 4: Local IndexedDB Verification History (wiped on sign-out)
 */
export default function VerifyCertificatePage() {
  const { code } = useParams<{ code: string }>();
  const [searchParams] = useSearchParams();
  const queryKey = searchParams.toString();
  const queryTarget = useMemo(
    () => parseVerificationQuery(new URLSearchParams(queryKey)),
    [queryKey],
  );
  const handledQueryRef = useRef<string | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const bn = language === 'bn';
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<HubTab>('code');
  const [typed, setTyped] = useState(code ?? '');

  // Trust code (`verify_code`) state
  const [trustLoading, setTrustLoading] = useState(false);
  const [trustError, setTrustError] = useState<string | null>(null);
  const [trustResult, setTrustResult] = useState<TrustVerificationResult | null>(null);
  const [trustNotFound, setTrustNotFound] = useState(false);

  // Performance report PDF SHA-256 state
  const [receiptInput, setReceiptInput] = useState('');
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [report, setReport] = useState<VerifiedPerformanceReport | null>(null);
  const [pdfState, setPdfState] = useState<PdfCheckState>('idle');
  const [pdfHash, setPdfHash] = useState('');
  const [pdfFileName, setPdfFileName] = useState('');

  // Local IndexedDB history
  const [history, setHistory] = useState<VerificationHistoryEntry[]>([]);

  const reloadHistory = useCallback(async () => {
    const rows = await listVerificationHistory();
    setHistory(rows);
  }, []);

  useEffect(() => {
    void reloadHistory();
  }, [reloadHistory]);

  // A path code and any recognized query target are ambiguous. Block the
  // path-driven RPCs as well as the query effect until the URL is corrected.
  const routeCode = code && !queryTarget ? code : '';
  const routeIsLegacy = routeCode.length > 0 && isCertificateCode(routeCode);
  const routeParsedDoc = useMemo(
    () => (routeCode.length > 0 && !routeIsLegacy ? parseDocCode(routeCode) : null),
    [routeCode, routeIsLegacy],
  );

  // Legacy course certificate query (`verify_certificate`) runs only for `BSDC-XXXX-XXXX-XXXX`.
  const verification = useCertificateVerification(routeIsLegacy ? routeCode : undefined);
  const certificate = routeIsLegacy ? verification.certificate : null;

  // Modern trust code query (`verify_code`) runs for valid `BSDC-(CT|NT|ID)-XXXXXXXX-D`.
  useEffect(() => {
    setTyped(code ?? '');
    if (!routeCode || routeIsLegacy) {
      setTrustResult(null);
      setTrustError(null);
      setTrustNotFound(false);
      return;
    }
    const parsed = parseDocCode(routeCode);
    if (!parsed.ok) {
      setTrustResult(null);
      setTrustNotFound(false);
      setTrustError(null);
      return;
    }
    let cancelled = false;
    setTrustLoading(true);
    setTrustError(null);
    setTrustNotFound(false);
    void verifyTrustCode(parsed.code)
      .then((res) => {
        if (cancelled) return;
        setTrustResult(res);
        setTrustNotFound(res === null);
        void reloadHistory();
      })
      .catch((err) => {
        if (cancelled) return;
        setTrustError(t(dataErrorKey(err)));
      })
      .finally(() => {
        if (!cancelled) setTrustLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [code, routeCode, routeIsLegacy, reloadHistory, t]);

  const parsedTypedDoc = useMemo(() => parseDocCode(typed), [typed]);
  const typedIsLegacy = useMemo(() => isLegacyCertificateCode(typed), [typed]);
  const ocrRepairedHint = useMemo(() => wasOcrRepaired(typed), [typed]);
  const canSubmitTyped = parsedTypedDoc.ok || typedIsLegacy;

  const submitCode = useCallback(
    (raw: string) => {
      const legacy = isLegacyCertificateCode(raw);
      if (legacy) {
        const clean = normaliseCertificateCode(raw);
        setActiveTab('code');
        void navigate(certificatePath(clean));
        return;
      }
      const parsed = parseDocCode(raw);
      if (parsed.ok) {
        setActiveTab('code');
        void navigate(certificatePath(parsed.code));
      }
    },
    [navigate],
  );

  const handleLookupReport = useCallback(
    async (rawId: string) => {
      const cleanId = normaliseReportReceiptId(rawId);
      if (!cleanId) {
        setReportError(
          bn
            ? 'একটি বৈধ রিপোর্ট রসিদ UUID লিখুন (যেমন 550e8400-e29b-...)।'
            : 'Enter a valid performance report receipt UUID.',
        );
        return;
      }
      setReportLoading(true);
      setReportError(null);
      setReport(null);
      setPdfState('idle');
      setPdfHash('');
      setPdfFileName('');
      try {
        const res = await verifyPerformanceReportReceipt(cleanId);
        if (!res) {
          setReportError(
            bn
              ? 'এই রসিদ আইডি দিয়ে কোনো চূড়ান্ত পারফরম্যান্স রিপোর্ট পাওয়া যায়নি।'
              : 'No finalized performance report was found for this receipt ID.',
          );
        } else {
          setReport(res);
          void reloadHistory();
        }
      } catch (err) {
        setReportError(t(dataErrorKey(err)));
      } finally {
        setReportLoading(false);
      }
    },
    [bn, reloadHistory, t],
  );

  useEffect(() => {
    const key = `${code ?? ''}|${queryKey}`;
    if (handledQueryRef.current === key) return;
    handledQueryRef.current = key;

    if (code) {
      if (queryTarget) {
        setQueryError(t('verify.malformed'));
        setTyped('');
        setReport(null);
        setTrustResult(null);
      } else {
        setQueryError(null);
      }
      return;
    }
    if (!queryTarget) {
      setQueryError(null);
      return;
    }
    if (queryTarget.kind === 'invalid') {
      setQueryError(t('verify.malformed'));
      setTyped('');
      setReceiptInput('');
      setReport(null);
      setTrustResult(null);
      setTrustNotFound(false);
      return;
    }
    if (queryTarget.kind === 'doc') {
      const legacy = isLegacyCertificateCode(queryTarget.value);
      const parsed = parseDocCode(queryTarget.value);
      if (!legacy && !parsed.ok) {
        setQueryError(t('verify.malformed'));
        setTyped(parsed.code);
        return;
      }
      setQueryError(null);
      setActiveTab('code');
      const clean = legacy ? normaliseCertificateCode(queryTarget.value) : parsed.code;
      void navigate(certificatePath(clean), { replace: true });
      return;
    }

    setQueryError(null);
    setActiveTab('pdf');
    setReceiptInput(queryTarget.value);
    void handleLookupReport(queryTarget.value);
  }, [code, handleLookupReport, navigate, queryKey, queryTarget, t]);

  const handleQrDetected = useCallback(
    (rawText: string) => {
      const extracted = extractVerificationTarget(rawText);
      if (!extracted) {
        toast.error(
          bn
            ? 'QR কোডে কোনো স্বীকৃত BSDC কোড বা রিপোর্ট আইডি পাওয়া যায়নি।'
            : 'No recognized BSDC verification code or report ID found in that QR code.',
        );
        return;
      }
      if (extracted.kind === 'report') {
        setReceiptInput(extracted.value);
        setActiveTab('pdf');
        toast.success(bn ? 'রিপোর্ট রসিদ শনাক্ত হয়েছে' : 'Report receipt detected');
        void handleLookupReport(extracted.value);
        return;
      }
      setTyped(extracted.value);
      toast.success(bn ? `কোড শনাক্ত: ${extracted.value}` : `Detected: ${extracted.value}`);
      submitCode(extracted.value);
    },
    [bn, handleLookupReport, submitCode],
  );

  const handlePdfSelected = useCallback(
    async (file: File | undefined) => {
      if (!file || !report) return;
      setPdfFileName(file.name);
      if (file.size > MAX_VERIFY_PDF_BYTES) {
        setPdfState('error');
        toast.error(
          bn ? '২৫ মেগাবাইটের ছোট PDF ফাইল বাছাই করুন।' : 'Choose a PDF file smaller than 25 MB.',
        );
        return;
      }
      setPdfState('hashing');
      try {
        const hex = await computeLocalPdfSha256(file);
        setPdfHash(hex);
        const ok = matchesSha256Hex(hex, report.sha256);
        setPdfState(ok ? 'match' : 'mismatch');
      } catch {
        setPdfState('error');
      }
    },
    [bn, report],
  );

  const credential =
    certificate !== null && !certificate.revoked
      ? {
          '@type': 'EducationalOccupationalCredential',
          name: certificate.courseTitle,
          credentialCategory: 'certificate',
          identifier: certificate.code,
          dateCreated: certificate.issuedAt,
          recognizedBy: { '@type': 'Organization', name: SITE.name, url: SITE.url },
        }
      : null;

  const tabs: ReadonlyArray<{ id: HubTab; label: string; icon: typeof SearchCheck }> = [
    { id: 'code', label: bn ? 'কোড যাচাই' : 'Code Check', icon: SearchCheck },
    { id: 'qr', label: bn ? 'QR স্ক্যানার' : 'QR Scanner', icon: QrCode },
    { id: 'pdf', label: bn ? 'PDF SHA-256' : 'PDF SHA-256', icon: FileCheck2 },
    {
      id: 'history',
      label: bn ? `ইতিহাস (${history.length})` : `History (${history.length})`,
      icon: History,
    },
  ];

  const copyVerifyLink = (value: string) => {
    const shareUrl = `${SITE.url}${certificatePath(value)}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(shareUrl).then(() => {
        toast.success(bn ? 'যাচাই লিংক কপি হয়েছে' : 'Verification link copied');
      });
    }
  };

  const stateTone = (state: string): 'green' | 'warn' | 'danger' | 'neutral' => {
    const lower = state.toLowerCase();
    if (lower === 'valid') return 'green';
    if (lower === 'expired' || lower === 'withdrawn') return 'warn';
    if (lower === 'revoked' || lower === 'invalid') return 'danger';
    return 'neutral';
  };

  return (
    <>
      <Seo
        title={t('verify.metaTitle')}
        description={t('verify.metaDescription')}
        path={code === undefined ? ROUTES.verifyCertificate : certificatePath(code)}
        noindex={code !== undefined || queryTarget !== null}
        jsonLd={credential === null ? [] : [credential]}
      />

      <div className="fab-container max-w-3xl space-y-5 py-6 sm:py-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionHeading
            title={bn ? 'BSDC ট্রাস্ট ও যাচাইকরণ হাব' : 'BSDC Trust & Verification Hub'}
            description={
              bn
                ? 'স্টাফ আইডি, সনদপত্র, অফিশিয়াল নোটিশ, QR কোড এবং পারফরম্যান্স রিপোর্টের SHA-256 অখণ্ডতা যাচাই করুন।'
                : 'Verify Staff ID cards, Course Certificates, Official Notices, QR codes, and local PDF SHA-256 report hashes.'
            }
          />
          <Link
            to={ROUTES.notices}
            className="rounded-xl border border-border bg-surface-2 px-3 py-1.5 text-xs font-semibold text-text hover:border-primary"
          >
            {bn ? 'নোটিশ বোর্ড' : 'Notice Board'}
          </Link>
        </div>

        {queryError ? <Alert tone="danger" title={queryError} /> : null}

        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Verification tools">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={
                  selected
                    ? 'inline-flex items-center gap-1.5 rounded-full border border-primary bg-primary px-3.5 py-1.5 text-xs font-semibold text-on-primary transition'
                    : 'inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-3.5 py-1.5 text-xs font-medium text-text transition hover:border-primary'
                }
              >
                <Icon size={14} aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {activeTab === 'code' ? (
          <div className="space-y-4">
            <Card className="space-y-3">
              <TextField
                label={bn ? 'ডকুমেন্ট বা সনদ কোড' : 'Document or certificate code'}
                hint={
                  bn
                    ? 'ফরম্যাট: BSDC-CT-XXXXXXXX-D, BSDC-NT-..., BSDC-ID-... অথবা BSDC-XXXX-XXXX-XXXX'
                    : 'Format: BSDC-CT-XXXXXXXX-D, BSDC-NT-..., BSDC-ID-..., or BSDC-XXXX-XXXX-XXXX'
                }
                value={typed}
                maxLength={24}
                spellCheck={false}
                className="font-mono"
                onChange={(event) => {
                  setTyped(event.target.value.toUpperCase());
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && canSubmitTyped) {
                    submitCode(typed);
                  }
                }}
              />

              {ocrRepairedHint ? (
                <Alert
                  tone="info"
                  title={
                    bn
                      ? `স্বয়ংক্রিয় OCR সংশোধন (O → 4, I → 8): ${normaliseDocCode(typed)}`
                      : `Auto OCR repair applied (O → 4, I → 8): ${normaliseDocCode(typed)}`
                  }
                />
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" disabled={!canSubmitTyped} onClick={() => submitCode(typed)}>
                  {t('verify.check')}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setActiveTab('qr')}>
                  <QrCode size={15} aria-hidden="true" />
                  {bn ? 'QR স্ক্যান করুন' : 'Scan QR'}
                </Button>
              </div>

              {typed.trim().length > 0 && !canSubmitTyped ? (
                <p className="text-xs text-muted">
                  {parsedTypedDoc.ok === false && parsedTypedDoc.reason === 'checksum'
                    ? bn
                      ? 'চেক-ডিজিট মেলেনি — শেষ সংখ্যাটি বা কোডটি আবার মিলিয়ে দেখুন।'
                      : 'Check digit failed — double-check the characters and trailing digit.'
                    : parsedTypedDoc.ok === false && parsedTypedDoc.reason === 'kind'
                      ? bn
                        ? 'অজানা ডকুমেন্ট ধরন (বৈধ ধরন: CT, NT, ID)।'
                        : 'Unknown document kind (expected CT, NT, or ID).'
                      : t('verify.malformed')}
                </p>
              ) : null}
            </Card>

            {routeParsedDoc && !routeParsedDoc.ok ? (
              <Alert
                tone="warning"
                title={
                  routeParsedDoc.reason === 'checksum'
                    ? bn
                      ? 'কোডের চেক-ডিজিট সঠিক নয়'
                      : 'Code failed check-digit validation'
                    : t('verify.malformed')
                }
              />
            ) : null}

            {trustLoading || verification.isLoading ? (
              <PageSkeleton label={t('common.loading')} />
            ) : null}

            {trustError ? <Alert tone="danger" title={trustError} /> : null}
            {verification.isError ? <Alert tone="danger" title={t('verify.failed')} /> : null}

            {trustNotFound || verification.notFound ? (
              <Alert tone="warning" title={t('verify.notFound')}>
                <p>{t('verify.notFoundBody')}</p>
              </Alert>
            ) : null}

            {trustResult !== null ? (
              <Card className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <HolographicBadge3D
                    label={
                      trustResult.valid
                        ? bn
                          ? 'যাচাইকৃত ও বৈধ'
                          : 'Verified Authentic'
                        : trustResult.state.toUpperCase()
                    }
                    subtitle={formatDocCode(trustResult.code)}
                    tone={trustResult.valid ? 'emerald' : 'gold'}
                    size="lg"
                  />
                  <Badge tone={stateTone(trustResult.state)}>
                    {docKindLabel(trustResult.kind, bn)}
                  </Badge>
                </div>

                <div className="space-y-1">
                  <h2 className="text-xl font-bold text-text">
                    {trustResult.subject || trustResult.code}
                  </h2>
                  {trustResult.detail ? (
                    <p className="text-sm text-muted">{trustResult.detail}</p>
                  ) : null}
                  {trustResult.reason ? (
                    <p className="text-xs text-muted">{trustResult.reason}</p>
                  ) : null}
                </div>

                <dl className="grid gap-3 rounded-xl border border-border bg-surface-2 p-3 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-muted">{bn ? 'ইস্যুকারী' : 'Issuer'}</dt>
                    <dd className="mt-0.5 font-semibold text-text">
                      {trustResult.issuer || SITE.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">{bn ? 'ইস্যুর তারিখ' : 'Issued'}</dt>
                    <dd className="mt-0.5 font-semibold text-text">
                      {trustResult.issuedOn ?? '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">{bn ? 'মোট যাচাই' : 'Verifications'}</dt>
                    <dd className="mt-0.5 font-semibold text-text">{trustResult.verifications}</dd>
                  </div>
                </dl>

                {trustResult.valid ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => copyVerifyLink(trustResult.code)}
                    >
                      <Copy size={14} aria-hidden="true" />
                      {bn ? 'লিংক কপি করুন' : 'Copy verify link'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        downloadVerificationCardSvg(
                          trustResult.code,
                          trustResult.subject,
                          trustResult.issuer,
                          docKindLabel(trustResult.kind, false),
                          `${SITE.url}${certificatePath(trustResult.code)}`,
                        )
                      }
                    >
                      <Download size={14} aria-hidden="true" />
                      {bn ? 'রসিদ কার্ড ডাউনলোড' : 'Download receipt card'}
                    </Button>
                  </div>
                ) : null}
              </Card>
            ) : null}

            {certificate !== null ? (
              <Card className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {certificate.revoked ? (
                    <div className="flex items-center gap-2 text-danger-text">
                      <ShieldAlert size={22} aria-hidden="true" />
                      <span className="text-base font-bold">{t('verify.revoked')}</span>
                    </div>
                  ) : (
                    <HolographicBadge3D
                      label={t('verify.valid')}
                      subtitle={certificate.code}
                      tone="emerald"
                      size="lg"
                      icon={<BadgeCheck size={18} aria-hidden="true" />}
                    />
                  )}
                  <Badge tone={certificate.revoked ? 'danger' : 'green'}>
                    {bn ? 'কোর্স সনদপত্র' : 'Course Certificate'}
                  </Badge>
                </div>

                <div>
                  <h2 className="text-xl font-bold text-text">{certificate.recipientName}</h2>
                  <p className="mt-1 text-sm text-muted">
                    <Link
                      to={coursePath(certificate.courseSlug)}
                      className="font-medium text-primary underline-offset-2 hover:underline"
                    >
                      {certificate.courseTitle}
                    </Link>
                  </p>
                  <p className="mt-2 text-xs text-muted">
                    {formatAbsoluteDate(new Date(certificate.issuedAt), language)}
                  </p>
                </div>

                {!certificate.revoked ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => copyVerifyLink(certificate.code)}
                    >
                      <Copy size={14} aria-hidden="true" />
                      {bn ? 'লিংক কপি করুন' : 'Copy verify link'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        downloadVerificationCardSvg(
                          certificate.code,
                          `${certificate.recipientName} — ${certificate.courseTitle}`,
                          SITE.name,
                          'Course Certificate',
                          `${SITE.url}${certificatePath(certificate.code)}`,
                        )
                      }
                    >
                      <Download size={14} aria-hidden="true" />
                      {bn ? 'রসিদ কার্ড ডাউনলোড' : 'Download receipt card'}
                    </Button>
                  </div>
                ) : null}
              </Card>
            ) : null}
          </div>
        ) : null}

        {activeTab === 'qr' ? <QrScannerPanel onDetected={handleQrDetected} /> : null}

        {activeTab === 'pdf' ? (
          <div className="space-y-4">
            <Card className="space-y-3">
              <h2 className="text-base font-bold text-text">
                {bn ? 'লোকাল PDF SHA-256 রিপোর্ট যাচাই' : 'Local PDF SHA-256 Report Verifier'}
              </h2>
              <p className="text-xs text-muted">
                {bn
                  ? 'আপনার PDF ফাইলের একটি বাইটও সার্ভারে আপলোড হয় না — সম্পূর্ণ হ্যাশিং ব্রাউজারের Web Crypto-তে সম্পন্ন হয় (সর্বোচ্চ ২৫ মেগাবাইট)।'
                  : 'Zero bytes leave your device. Your browser hashes the PDF locally via Web Crypto (up to 25 MB) and compares against the signed registry digest.'}
              </p>
              <TextField
                label={bn ? 'রিপোর্ট রসিদ UUID' : 'Performance report receipt UUID'}
                hint="e.g. 550e8400-e29b-41d4-a716-446655440000"
                value={receiptInput}
                spellCheck={false}
                className="font-mono"
                onChange={(event) => setReceiptInput(event.target.value)}
              />
              <Button
                type="button"
                disabled={reportLoading || receiptInput.trim().length < 8}
                onClick={() => {
                  void handleLookupReport(receiptInput);
                }}
              >
                {reportLoading
                  ? bn
                    ? 'খোঁজা হচ্ছে...'
                    : 'Looking up...'
                  : bn
                    ? 'রসিদ যাচাই করুন'
                    : 'Look up receipt'}
              </Button>
              {reportError ? <Alert tone="warning" title={reportError} /> : null}
            </Card>

            {report ? (
              <Card className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-text">{report.title || report.app}</h3>
                    <p className="text-xs text-muted">
                      {report.app} · {report.days}d · {report.generatedAt.slice(0, 10)}
                    </p>
                  </div>
                  <Badge tone="green">{bn ? 'রসিদ বৈধ' : 'Receipt Valid'}</Badge>
                </div>

                <div className="rounded-xl border border-border bg-surface-2 p-3">
                  <p className="text-xs font-medium text-muted">
                    {bn ? 'রেজিস্ট্রি SHA-256:' : 'Expected registry SHA-256:'}
                  </p>
                  <p className="mt-1 break-all font-mono text-xs text-text">{report.sha256}</p>
                </div>

                <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-surface-2 p-6 text-center transition hover:border-primary">
                  <Upload size={22} className="text-primary" aria-hidden="true" />
                  <span className="text-sm font-semibold text-text">
                    {bn
                      ? 'তুলনা করার জন্য PDF ফাইল নির্বাচন করুন'
                      : 'Drop or choose PDF file to verify'}
                  </span>
                  <span className="text-xs text-muted">
                    {pdfFileName ||
                      (bn ? 'সর্বোচ্চ ২৫ মেগাবাইট · সম্পূর্ণ লোকাল' : 'Max 25 MB · hashed locally')}
                  </span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      void handlePdfSelected(file);
                      event.target.value = '';
                    }}
                  />
                </label>

                {pdfState === 'hashing' ? (
                  <Alert
                    tone="info"
                    title={bn ? 'SHA-256 হিসাব করা হচ্ছে...' : 'Computing SHA-256 locally...'}
                  />
                ) : null}
                {pdfState === 'match' ? (
                  <Alert
                    tone="success"
                    title={
                      bn
                        ? 'অখণ্ডতা নিশ্চিত — PDF ফাইলটি মূল স্বাক্ষরিত কপির সাথে হুবহু মিলেছে।'
                        : 'Integrity verified — this PDF matches the signed registry hash byte-for-byte.'
                    }
                  >
                    <p className="break-all font-mono text-xs">{pdfHash}</p>
                  </Alert>
                ) : null}
                {pdfState === 'mismatch' ? (
                  <Alert
                    tone="danger"
                    title={
                      bn
                        ? 'হ্যাশ মেলেনি — ফাইলটি পরিবর্তিত হয়েছে বা অন্য রসিদের কপি।'
                        : 'Hash mismatch — this file has been altered or belongs to a different receipt.'
                    }
                  >
                    <p className="break-all font-mono text-xs">{pdfHash}</p>
                  </Alert>
                ) : null}
                {pdfState === 'error' ? (
                  <Alert
                    tone="danger"
                    title={bn ? 'PDF ফাইলটি পড়া যায়নি।' : 'Could not hash the selected PDF file.'}
                  />
                ) : null}
              </Card>
            ) : null}
          </div>
        ) : null}

        {activeTab === 'history' ? (
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-text">
                  {bn ? 'লোকাল যাচাইকরণ ইতিহাস' : 'Local Verification History'}
                </h2>
                <p className="text-xs text-muted">
                  {bn
                    ? 'শুধু এই ব্রাউজারের IndexedDB-তে সংরক্ষিত থাকে এবং সাইন-আউট করলে স্বয়ংক্রিয়ভাবে মুছে যায়।'
                    : 'Stored only in this browser via IndexedDB and cleared automatically on sign-out.'}
                </p>
              </div>
              {history.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void clearVerificationHistory().then(() => {
                      setHistory([]);
                      toast.success(
                        bn ? 'ইতিহাস মুছে ফেলা হয়েছে' : 'Verification history cleared',
                      );
                    });
                  }}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  {bn ? 'সব মুছুন' : 'Clear all'}
                </Button>
              ) : null}
            </div>

            {history.length === 0 ? (
              <EmptyState
                icon={<CheckCircle2 size={22} />}
                title={bn ? 'এখনো কোনো যাচাইকরণ নেই' : 'No verifications recorded yet'}
                description={
                  bn
                    ? 'যেকোনো কোড, QR বা রিপোর্ট যাচাই করলে এখানে দ্রুত পুনরায় দেখার তালিকা তৈরি হবে।'
                    : 'Verify any BSDC code, QR, or performance report to keep a quick local log here.'
                }
              />
            ) : (
              <ul className="space-y-2">
                {history.map((entry) => (
                  <li key={entry.code}>
                    <button
                      type="button"
                      onClick={() => {
                        if (entry.kind === 'RP') {
                          setReceiptInput(entry.code);
                          setActiveTab('pdf');
                          void handleLookupReport(entry.code);
                        } else {
                          setTyped(entry.code);
                          submitCode(entry.code);
                        }
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-surface-2 px-3.5 py-2.5 text-left transition hover:border-primary"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs font-semibold text-text">
                          {entry.code}
                        </p>
                        <p className="truncate text-xs text-muted">
                          {entry.subject || docKindLabel(entry.kind, bn)}
                        </p>
                      </div>
                      <Badge tone={stateTone(entry.state)}>{entry.state}</Badge>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ) : null}
      </div>
    </>
  );
}
