import { Command } from 'cmdk';
import {
  BadgeCheck,
  Bell,
  BookOpen,
  Briefcase,
  CalendarDays,
  Clock,
  Code2,
  Contrast,
  FileText,
  FolderGit2,
  Github,
  Home,
  Info,
  Languages,
  Mail,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  Moon,
  Package,
  PenSquare,
  PlusCircle,
  ScrollText,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Sun,
  User,
  Users,
  Wand2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Kbd } from '@/design-system';
import { useFocusTrap } from '@/hooks/use-focus-trap';
import { useRichSuggestions } from '@/hooks/use-search';
import { changeLanguage } from '@/i18n';
import {
  coursePath,
  groupPath,
  jobPath,
  postPath,
  profilePath,
  projectPath,
  ROUTES,
  SITE,
} from '@/lib/site';
import type { RichSearchSuggestion } from '@/lib/search/search-types';
import { useAuthStore } from '@/store/auth-store';
import { useMotionStore } from '@/store/motion-store';
import { useThemeStore } from '@/store/theme-store';
import { useUiStore } from '@/store/ui-store';

interface PaletteAction {
  id: string;
  label: string;
  icon: ReactNode;
  run: () => void;
}

interface RecentJump {
  path: string;
  label: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

const RECENT_STORAGE_KEY = 'bsdc.palette.recent';
const MAX_RECENT = 4;

function readRecentJumps(): RecentJump[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is RecentJump =>
          typeof entry === 'object' &&
          entry !== null &&
          typeof (entry as Record<string, unknown>)['path'] === 'string' &&
          typeof (entry as Record<string, unknown>)['label'] === 'string' &&
          ((entry as Record<string, unknown>)['path'] as string).startsWith('/'),
      )
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

function writeRecentJump(jump: RecentJump): RecentJump[] {
  const next = [jump, ...readRecentJumps().filter((item) => item.path !== jump.path)].slice(
    0,
    MAX_RECENT,
  );
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable in private mode.
  }
  return next;
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as Record<string, unknown>;
  const ctor = win['SpeechRecognition'] ?? win['webkitSpeechRecognition'];
  return typeof ctor === 'function' ? (ctor as SpeechRecognitionCtor) : null;
}

function suggestionPath(suggestion: RichSearchSuggestion): string {
  switch (suggestion.kind) {
    case 'person':
      return profilePath(suggestion.slug, suggestion.id);
    case 'group':
      return groupPath(suggestion.slug);
    case 'course':
      return coursePath(suggestion.slug);
    case 'post':
      return postPath(suggestion.slug);
    case 'job':
      return suggestion.slug.length > 0 ? jobPath(suggestion.slug) : ROUTES.jobs;
    case 'project':
      return projectPath(suggestion.slug);
  }
}

function suggestionIcon(kind: RichSearchSuggestion['kind']): ReactNode {
  switch (kind) {
    case 'person':
      return <User size={16} />;
    case 'group':
      return <Users size={16} />;
    case 'course':
      return <BookOpen size={16} />;
    case 'post':
      return <FileText size={16} />;
    case 'job':
      return <Briefcase size={16} />;
    case 'project':
      return <FolderGit2 size={16} />;
  }
}

/**
 * Spatial Emerald 2.0 Spotlight command menu (Ctrl+K, Cmd+K or "/").
 * Features bilingual fuzzy navigation, live DB search suggestions, voice search
 * (backed by `microphone=(self)`), recent jumps, quick-create entries, AAA
 * high-contrast toggle, and Spatial 3D motion controls.
 */
export function CommandPalette() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const panelRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const [term, setTerm] = useState('');
  const [listening, setListening] = useState(false);
  const [recent, setRecent] = useState<RecentJump[]>(() => readRecentJumps());
  const { suggestions } = useRichSuggestions(term);
  const open = useUiStore((state) => state.commandPaletteOpen);
  const setOpen = useUiStore((state) => state.setCommandPaletteOpen);
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const setTheme = useThemeStore((state) => state.setPreference);
  const setMotion = useMotionStore((state) => state.setPreference);
  const voiceSupported = getSpeechRecognitionCtor() !== null;
  useFocusTrap(panelRef, open);

  const stopVoice = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore already-stopped instances.
    }
    recognitionRef.current = null;
    setListening(false);
  }, []);

  const toggleVoice = useCallback(() => {
    if (listening) {
      stopVoice();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = i18n.language === 'bn' ? 'bn-BD' : 'en-US';
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript?.trim();
        if (transcript) setTerm(transcript);
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => {
        recognitionRef.current = null;
        setListening(false);
      };
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  }, [i18n.language, listening, stopVoice]);

  useEffect(() => {
    if (!open) {
      stopVoice();
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen, stopVoice]);

  if (!open || typeof document === 'undefined') return null;

  const close = () => {
    stopVoice();
    setOpen(false);
  };
  const go = (path: string, recordLabel?: string) => () => {
    if (recordLabel) {
      setRecent(writeRecentJump({ path, label: recordLabel }));
    }
    void navigate(path);
    close();
  };

  const quickCreate: PaletteAction[] = signedIn
    ? [
        {
          id: 'create-post',
          label: t('palette.actions.newPost'),
          icon: <PenSquare size={16} />,
          run: go(ROUTES.compose, t('palette.actions.newPost')),
        },
        {
          id: 'create-directory',
          label: t('palette.actions.createDirectory'),
          icon: <PlusCircle size={16} />,
          run: go(ROUTES.create, t('palette.actions.createDirectory')),
        },
      ]
    : [];

  const navigation: PaletteAction[] = [
    {
      id: 'home',
      label: t('palette.actions.goHome'),
      icon: <Home size={16} />,
      run: go(ROUTES.home, t('nav.home')),
    },
    {
      id: 'groups',
      label: t('palette.actions.goGroups'),
      icon: <Users size={16} />,
      run: go(ROUTES.groups, t('nav.groups')),
    },
    {
      id: 'events',
      label: t('palette.actions.goEvents'),
      icon: <CalendarDays size={16} />,
      run: go(ROUTES.events, t('nav.events')),
    },
    {
      id: 'learn',
      label: t('palette.actions.goLearn'),
      icon: <BookOpen size={16} />,
      run: go(ROUTES.learn, t('nav.learn')),
    },
    {
      id: 'jobs',
      label: t('palette.actions.goJobs'),
      icon: <Briefcase size={16} />,
      run: go(ROUTES.jobs, t('nav.jobs')),
    },
    {
      id: 'freelance',
      label: t('palette.actions.goFreelance'),
      icon: <Sparkles size={16} />,
      run: go(ROUTES.freelance, t('freelance.title')),
    },
    {
      id: 'projects',
      label: t('palette.actions.goProjects'),
      icon: <FolderGit2 size={16} />,
      run: go(ROUTES.projects, t('nav.projects')),
    },
    {
      id: 'verified',
      label: t('palette.actions.goVerified'),
      icon: <BadgeCheck size={16} />,
      run: go(ROUTES.badge, t('badge.nav.title')),
    },
    {
      id: 'playground',
      label: t('palette.actions.goPlayground'),
      icon: <Code2 size={16} />,
      run: go(ROUTES.playground, t('playground.title')),
    },
    ...(signedIn
      ? [
          {
            id: 'messages',
            label: t('palette.actions.goMessages'),
            icon: <MessageSquare size={16} />,
            run: go(ROUTES.messages, t('messages.open')),
          },
          {
            id: 'notifications',
            label: t('palette.actions.goNotifications'),
            icon: <Bell size={16} />,
            run: go(ROUTES.notifications, t('notifications.open')),
          },
          {
            id: 'settings',
            label: t('palette.actions.goSettings'),
            icon: <Settings size={16} />,
            run: go(ROUTES.settingsAccount, t('settings.title')),
          },
        ]
      : []),
    {
      id: 'about',
      label: t('palette.actions.goAbout'),
      icon: <Info size={16} />,
      run: go(ROUTES.about, t('nav.about')),
    },
    {
      id: 'guidelines',
      label: t('palette.actions.goGuidelines'),
      icon: <ScrollText size={16} />,
      run: go(ROUTES.guidelines, t('nav.guidelines')),
    },
    {
      id: 'contact',
      label: t('palette.actions.goContact'),
      icon: <Mail size={16} />,
      run: go(ROUTES.contact, t('nav.contact')),
    },
  ];

  const preferences: PaletteAction[] = [
    {
      id: 'theme-light',
      label: t('palette.actions.themeLight'),
      icon: <Sun size={16} />,
      run: () => {
        setTheme('light');
        close();
      },
    },
    {
      id: 'theme-dark',
      label: t('palette.actions.themeDark'),
      icon: <Moon size={16} />,
      run: () => {
        setTheme('dark');
        close();
      },
    },
    {
      id: 'theme-high-contrast',
      label: t('palette.actions.themeHighContrast'),
      icon: <Contrast size={16} />,
      run: () => {
        setTheme('high-contrast');
        close();
      },
    },
    {
      id: 'theme-system',
      label: t('palette.actions.themeSystem'),
      icon: <Monitor size={16} />,
      run: () => {
        setTheme('system');
        close();
      },
    },
    {
      id: 'motion-full3d',
      label: t('palette.actions.motionFull3d'),
      icon: <Wand2 size={16} />,
      run: () => {
        setMotion('full3d');
        close();
      },
    },
    {
      id: 'motion-balanced',
      label: t('palette.actions.motionBalanced'),
      icon: <Wand2 size={16} />,
      run: () => {
        setMotion('balanced');
        close();
      },
    },
    {
      id: 'motion-reduced',
      label: t('palette.actions.motionReduced'),
      icon: <Wand2 size={16} />,
      run: () => {
        setMotion('reduced');
        close();
      },
    },
    {
      id: 'lang-en',
      label: t('palette.actions.languageEnglish'),
      icon: <Languages size={16} />,
      run: () => {
        void changeLanguage('en');
        close();
      },
    },
    {
      id: 'lang-bn',
      label: t('palette.actions.languageBangla'),
      icon: <Languages size={16} />,
      run: () => {
        void changeLanguage('bn');
        close();
      },
    },
  ];

  const resources: PaletteAction[] = [
    {
      id: 'repository',
      label: t('palette.actions.openRepository'),
      icon: <Github size={16} />,
      run: () => {
        window.open(SITE.repository, '_blank', 'noopener,noreferrer');
        close();
      },
    },
  ];

  // Live suggestions come from the database; row policies decide visibility.
  const found: PaletteAction[] = suggestions.map((suggestion) => {
    const label =
      suggestion.subtitle.length > 0
        ? `${suggestion.title} · ${suggestion.subtitle}`
        : suggestion.title;
    return {
      id: `${suggestion.kind}-${suggestion.id}-${suggestion.slug}`,
      label,
      icon: suggestionIcon(suggestion.kind),
      run: go(suggestionPath(suggestion), suggestion.title),
    };
  });

  if (term.trim().length >= 2) {
    found.push({
      id: 'search-all',
      label: t('palette.actions.searchFor', { term: term.trim() }),
      icon: <Search size={16} />,
      run: go(`${ROUTES.search}?q=${encodeURIComponent(term.trim())}`),
    });
  }

  const recentActions: PaletteAction[] =
    term.trim().length === 0
      ? recent.map((entry) => ({
          id: `recent-${entry.path}`,
          label: entry.label,
          icon: <Clock size={16} />,
          run: go(entry.path, entry.label),
        }))
      : [];

  // Local commerce in its own group: the marketplace is a Bangladeshi
  // destination, not a global one, so it never sits beside Home.
  const regionCommerce: PaletteAction[] = [
    {
      id: 'market',
      label: t('palette.actions.goMarket'),
      icon: <ShoppingBag size={16} />,
      run: go(ROUTES.market, t('nav.shop')),
    },
    ...(signedIn
      ? [
          {
            id: 'market-cart',
            label: t('cart.title'),
            icon: <ShoppingCart size={16} />,
            run: go(ROUTES.marketCart, t('cart.title')),
          },
          {
            id: 'market-orders',
            label: t('orders.title'),
            icon: <Package size={16} />,
            run: go(ROUTES.marketOrders, t('orders.title')),
          },
        ]
      : []),
  ];

  const groups = [
    ...(found.length > 0
      ? [{ key: 'results', heading: t('palette.groups.results'), items: found }]
      : []),
    ...(recentActions.length > 0
      ? [{ key: 'recent', heading: t('palette.groups.recent'), items: recentActions }]
      : []),
    ...(quickCreate.length > 0
      ? [{ key: 'quick-create', heading: t('palette.groups.quickCreate'), items: quickCreate }]
      : []),
    { key: 'navigation', heading: t('palette.groups.navigation'), items: navigation },
    {
      key: 'region',
      heading: `${t('region.label', { defaultValue: 'Bangladesh' })} · ${t('region.commerce', { defaultValue: 'Local commerce' })}`,
      items: regionCommerce,
    },
    { key: 'preferences', heading: t('palette.groups.preferences'), items: preferences },
    { key: 'resources', heading: t('palette.groups.resources'), items: resources },
  ];

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-8">
      <button
        type="button"
        aria-label={t('common.close')}
        onClick={close}
        className="absolute inset-0 h-full w-full cursor-default bg-scrim/55 backdrop-blur-sm"
      />
      <div
        ref={panelRef}
        className="bsdc-cmdk bsdc-glass-modal relative z-10 mt-6 w-full max-w-xl animate-fade-up overflow-hidden rounded-3xl"
      >
        <Command label={t('palette.placeholder')} loop>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search size={18} aria-hidden="true" className="shrink-0 text-muted" />
            <Command.Input
              placeholder={listening ? t('palette.voiceListening') : t('palette.placeholder')}
              value={term}
              onValueChange={setTerm}
            />
            {voiceSupported ? (
              <button
                type="button"
                onClick={toggleVoice}
                aria-label={listening ? t('palette.voiceStop') : t('palette.voiceStart')}
                aria-pressed={listening}
                className={
                  listening
                    ? 'fab-tap inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-danger text-on-danger'
                    : 'fab-tap inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-muted hover:bg-surface-2 hover:text-text'
                }
              >
                {listening ? (
                  <MicOff size={16} aria-hidden="true" />
                ) : (
                  <Mic size={16} aria-hidden="true" />
                )}
              </button>
            ) : null}
          </div>
          <Command.List className="fab-scroll max-h-[60dvh] overflow-y-auto p-2">
            <Command.Empty>{t('palette.empty')}</Command.Empty>
            {groups.map((group) => (
              <Command.Group key={group.key} heading={group.heading}>
                {group.items.map((action) => (
                  <Command.Item key={action.id} value={action.label} onSelect={action.run}>
                    <span aria-hidden="true" className="text-muted">
                      {action.icon}
                    </span>
                    <span className="fab-truncate">{action.label}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ))}
          </Command.List>
        </Command>
        <p className="flex items-center gap-1.5 border-t border-border px-3 py-2 text-2xs text-muted">
          <Kbd>Ctrl</Kbd>
          <Kbd>K</Kbd>
          <span className="fab-truncate">{t('palette.hint')}</span>
        </p>
      </div>
    </div>,
    document.body,
  );
}
