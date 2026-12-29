# BSDC Light Theme — Screen-by-Screen Layout Blueprints

> **Role**: Principal Android UI/UX Designer & Senior Jetpack Compose Architect
> **Design System**: Material 3 Expressive + Jetpack Compose Light Theme
> **Visual Identity**: Crisp, airy, GitHub/Linear-inspired light UI with emerald brand accent

---

## Navigation

| Section | Screens | Range |
|---------|---------|-------|
| **A. Onboarding** | Splash/Value Carousel, Auth, Tech-Stack/Interest Picker | 1–3 |
| **B. Feed & Content** | Home Feed, Article/Discussion Reader, Markdown Composer, Poll & Q&A Creator, Explore/Search | 4–8 |
| **C. Gamification & AI** | Streak & Activity Hub, Mini AI Chat, Badges Gallery, Badge Detail & Progress | 9–12 |
| **D. Jobs/Marketplace/OSS** | Jobs Board, Job Detail & Applicant Manager, OSS Project Showcase, Developer Marketplace | 13–16 |
| **E. Communities/Messaging/Profile** | Communities Directory, Group Workspace & Channels, DMs/Inbox, Chat, Notifications, Profile & Settings | 17–22 |

---

## Design Tokens Quick Reference

All screens reference these tokens from `BsdcLightColors`, `BsdcLightTypography`, and `BsdcLightElevation`:

| Token | Hex | Usage |
|-------|-----|-------|
| Canvas Background | `#F8FAFC` | Screen base |
| Surface | `#FFFFFF` | Cards, sheets, toolbars |
| Surface Variant | `#F1F5F9` | Input fields, chips, skeletons |
| Border Default | `#E2E8F0` | Hairline borders on all cards |
| Border Subtle | `#F1F5F9` | Subtle dividers |
| Brand Primary | `#0F6B43` | Primary CTA, active states |
| Brand Container | `#E8F5EF` | Secondary buttons, tag backgrounds |
| Brand Primary Variant | `#059669` | Interactive highlights, hover |
| Brand Disabled | `#CBD5E1` | Disabled primary |
| Text Primary | `#0F172A` | Titles, body text |
| Text Secondary | `#475569` | Metadata, captions |
| Text Tertiary | `#94A3B8` | Placeholders, hints |
| Surface Inverse | `#0F172A` | Code block backgrounds |
| Code Text | `#E2E8F0` | Code block default text |

---

## A. Onboarding (Screens 1–3)

### Screen 1 — Splash & Value Carousel

**Purpose**: App launch, brand introduction, and onboarding value proposition.

**Layout** (portrait):
```
┌─────────────────────────────┐
│  🟢 BSDC  (centered logo)     │  ← Brand mark on canvas background
│                             │
│  Build. Ship. DevOps. Repeat.  │  ← DisplayMedium title (30sp Bold)
│  Developer-first community  │  ← BodyMedium subtitle
│  for Bangladesh's engineers.  │
│                             │
│  ┌───────────────────────┐ │
│  │   Valuation slide      │ │  ← Card: Surface, 22dp radius, 2dp elevation
│  │   (animated carousel)   │ │
│  │   • Real-time signals  │ │
│  │   • Verified developers │ │
│  └───────────────────────┘ │
│                             │
│  ○────────○────────○────────○ │  ← Carousel pagination dots (active = BrandPrimary)
│                             │
│  ┌───────────────────────┐ │
│  │   Get Started           │ │  ← BsdcLightButton PRIMARY, 12dp radius
│  └───────────────────────┘ │
│     Skip                    │  ← TextButton (BrandPrimaryVariant text)
└─────────────────────────────┘
```

**Hierarchy**:
1. **Brand mark** — centered, 72dp container on BrandContainer, forest-emerald glyph
2. **Hero title** — DisplayMedium (30sp Bold), TextPrimary, centered
3. **Subtitle** — BodyMedium (14sp), TextSecondary, centered, max 2 lines
4. **Carousel** — 3-slide animated carousel in a Surface card (2dp elevation, 1dp border)
5. **Pagination dots** — animated spring transitions; active dot in BrandPrimary
6. **CTA** — Full-width BsdcLightButton PRIMARY "Get Started"
7. **Skip** — TextButton at bottom

**Legacy defect resolution**:
- Heavy dark-green splash → airy canvas background with centered brand mark
- No animation → spring-animated carousel with fade transitions
- Cluttered → generous spacing (24dp gaps between sections)

---

### Screen 2 — Authentication (Login / Signup)

**Purpose**: User authentication with email/Google flow.

**Layout**:
```
┌─────────────────────────────┐
│  ← Back (BsdcLightBackButton) │  ← 40dp circular, 1dp border
│                             │
│  Welcome back               │  ← HeadlineLarge (28sp ExtraBold)
│  Sign in to BSDC            │  ← BodyMedium, TextSecondary
│                             │
│  ┌───────────────────────┐ │
│  │  Email address         │ │  ← TextField, SurfaceVariant fill, 1dp border
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │  Password              │ │  ← TextField with password visibility toggle
│  └───────────────────────┘ │
│                             │
│  Forgot password?           │  ← TextButton (BrandPrimaryVariant)
│                             │
│  ┌───────────────────────┐ │
│  │     Continue           │ │  ← BsdcLightButton PRIMARY (full width)
│  └───────────────────────┘ │
│                             │
│  ──── or ────               │  ← Divider, TextTertiary
│  ┌───────────────────────┐ │
│  │   Sign in with Google  │ │  ← BsdcLightButton OUTLINED (full width)
│  └───────────────────────┘ │
│                             │
│  Don't have an account?      │  ← TextButton
│  Create one                  │
└─────────────────────────────┘
```

**Hierarchy**:
1. **Back button** — BsdcLightBackButton (fixes cramped back button defect)
2. **Welcome heading** — HeadlineLarge, centered
3. **Form fields** — SurfaceVariant-filled TextFields with 1dp borders
4. **Submit** — Full-width PRIMARY button
5. **Google sign-in** — OUTLINED button
6. **Signup link** — TextButton

**Legacy defect resolution**:
- Cramped back buttons → 40dp circular BsdcLightBackButton with proper status bar inset
- Basic text boxes → SurfaceVariant fields with hairline borders
- Low-contrast → TextPrimary on Surface fields, clear error states in Error color

---

### Screen 3 — Tech-Stack / Interest Picker

**Purpose**: Collect developer interests for personalized feed.

**Layout**:
```
┌─────────────────────────────┐
│  ← Back                     │
│  Pick your interests        │  ← HeadlineLarge
│  Tailor your BSDC feed       │  ← BodyMedium, TextSecondary
│                             │
│  ── Languages ────────────── │  ← TitleSmall section label (LabelXSmall overline)
│  ┌──────┐ ┌──────┐ ┌──────┐│
│  │Kotlin │ │Java  │ │Python ││  ← FilterPill row (SurfaceVariant, selected = BrandContainer)
│  └──────┘ └──────┘ └──────┘│
│  ┌──────┐ ┌──────┐          │
│  │Flutter│ │Go    │          │
│  └──────┘ └──────┘          │
│                             │
│  ── Frameworks ───────────── │
│  ┌──────┐ ┌──────┐ ┌──────┐│
│  │React  │ │Spring │ │Django││
│  └──────┘ └──────┘ └──────┘│
│                             │
│  ── Role ─────────────────── │
│  ┌──────┐ ┌──────┐ ┌──────┐│
│  │Mobile │ │Backend│ │DevOps││
│  └──────┘ └──────┘ └──────┘│
│                             │
│  ┌───────────────────────┐ │
│  │   Continue            │ │  ← BsdcLightButton PRIMARY (full width)
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **Back button** — BsdcLightBackButton
2. **Title** — HeadlineLarge + BodyMedium subtitle
3. **Section headers** — LabelXSmall overline (BrandPrimaryVariant)
4. **Interest chips** — LazyRow of FilterPills; selected state = BrandContainer bg + BrandPrimary text; unselected = SurfaceVariant bg + TextSecondary
5. **Continue** — Full-width PRIMARY button

**Legacy defect resolution**:
- No visual hierarchy → overline section labels with BrandPrimaryVariant color
- Cramped pills → 40dp touch targets with 8dp horizontal padding
- No selected feedback → BrandContainer background + BrandPrimary text on selection

---

## B. Feed & Content (Screens 4–8)

### Screen 4 — Home Feed (6 Tabs)

**Purpose**: Primary content discovery with tabbed filters.

**Layout**:
```
┌─────────────────────────────┐
│  🟢 BSDC         🔍  ⚙     │  ← BsdcLightTopBar with search & settings icons
├─────────────────────────────┤
│  [For You] [Trending] [Code] │  ← 6-tab filter row (pill selector, spring animated)
│  [Jobs] [AI] [Communities]   │      active tab = BrandPrimary text + BrandContainer bg
├─────────────────────────────┤
│  ┌───────────────────────┐ │
│  │ BsdcLightFeedCard #1   │ │  ← Surface card, 22dp radius, 2dp elevation
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ BsdcLightFeedCard #2   │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ BsdcLightFeedCard #3   │ │
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ BsdcLightSkeletonCard  │ │  ← Shimmer loader during pagination
│  └───────────────────────┘ │
├─────────────────────────────┤
│  🏠    ⚙️  ✚   ✉   🌐       │  ← BsdcLightBottomNav (5 tabs)
└─────────────────────────────┘
```

**Tabs**: For You · Trending · Code · Jobs · AI · Communities

**Hierarchy**:
1. **TopBar** — Title "BSDC" + search icon (opens search) + settings icon
2. **Tab row** — Horizontal scrollable 6-tab pill selector with spring-animated indicator
3. **Feed cards** — BsdcLightFeedCard list (author, title, excerpt, tags, reactions)
4. **Skeleton shimmer** — BsdcLightSkeletonCard during loading
5. **Bottom nav** — 5-tab BsdcLightBottomNav

**Legacy defect resolution**:
- Dense green cards → clean white cards with hairline borders
- No tab animation → spring-animated indicator
- Broken pill outlines → proper SurfaceVariant/BrandContainer pill states

---

### Screen 5 — Article / Discussion Reader

**Purpose**: Full-screen reading experience for posts and discussions.

**Layout**:
```
┌─────────────────────────────┐
│  ← Back          ☆  📤      │  ← BsdcLightTopBar with bookmark & share
├─────────────────────────────┤
│  @author_handle  ● verified │  ← Author row with verified badge
│  2h ago · 4 min read         │  ← Metadata, TextSecondary
│                             │
│  Article Title Here         │  ← HeadlineMedium (24sp Bold)
│                             │
│  ┌───────────────────────┐ │
│  │  #tag #tag #tag        │ │  ← Tag chips row (tone-paired)
│  └───────────────────────┘ │
│                             │
│  Article body text in      │  ← BodyLarge (16sp), line height 24sp
│  BodyMedium text. More    │
│  text here.                │
│                             │
│  ┌───────────────────────┐ │
│  │ def example():         │ │  ← BsdcLightCodeBlock (dark, syntax highlighted)
│  │     return "hi"        │ │
│  └───────────────────────┘ │
│                             │
│  More article text…        │
│                             │
│  ── Comments (12) ─────────│  ← Section header
│  ┌───────────────────────┐ │
│  │ Comment #1 (avatar,    │ │  ← Comment card
│  │ name, text)            │ │
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ 💬 Add a comment…      │ │  ← BsdcLightFloatingInputBar
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Back button + bookmark (filled = BrandPrimary) + share
2. **Author row** — Avatar, name, verified badge, handle, timestamp
3. **Article title** — HeadlineMedium (24sp Bold)
4. **Tag chips** — Tone-paired chips
5. **Article body** — BodyLarge text with generous line height (24sp)
6. **Code blocks** — BsdcLightCodeBlock with syntax highlighting + copy
7. **Comments section** — Comment cards in Surface
8. **Floating input** — BsdcLightFloatingInputBar

**Legacy defect resolution**:
- Cramped reader → generous spacing, BodyLarge with 24sp line height
- No syntax highlighting → BsdcLightCodeBlock with GitHub-Dark-inspired tokens
- No floating comment → BsdcLightFloatingInputBar at bottom

---

### Screen 6 — Markdown / Snippet Composer

**Purpose**: Create posts with full markdown formatting and live preview.

**Layout**:
```
┌─────────────────────────────┐
│  New Post    Edit | Preview │  ← BsdcLightTopBar with Edit/Preview toggle + Publish
│  ← Back          Publish    │
├─────────────────────────────┤
│  ⚡  B  I  <>  { } 🔗 🖼  📊  │  ← Sticky formatting toolbar (BsdcLightMarkdownEditor)
│                             │
│  ┌───────────────────────┐ │
│  │  Post title           │ │  ← Title TextField
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ Write your post…      │ │  ← Markdown text field (CanvasBackground fill)
│  │                      │ │
│  │  # Heading            │ │
│  │  Body text with      │ │
│  │  inline `code`.      │ │
│  │                      │ │
│  │  ```kotlin            │ │
│  │  fun main() { }      │ │
│  │  ```                 │ │
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │  #tags  📍 Location   │ │  ← Post metadata row (tags, location, visibility)
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title "New Post" + Edit/Preview TextButton toggle + Publish button
2. **Sticky formatting toolbar** — Bold, Italic, Inline Code, Code Block (with language selector popup), Link, Image, Poll
3. **Title field** — SurfaceVariant TextField
4. **Editor** — Full-height markdown TextField on CanvasBackground
5. **Metadata row** — Tags, location, visibility selector

**Legacy defect resolution**:
- Basic text boxes → structured sticky toolbar with iconography
- No preview → Edit/Preview tab toggle with live rendering
- No code highlighting → Code Block action with language selector
- No metadata → dedicated metadata row

---

### Screen 7 — Poll & Q&A Creator

**Purpose**: Create polls and Q&A posts.

**Layout**:
```
┌─────────────────────────────┐
│  New Poll      Publish      │
│  ← Back                     │
├─────────────────────────────┤
│  Question                  │  ← HeadlineMedium placeholder
│  ┌───────────────────────┐ │
│  │ What's your preferred │ │
│  │ language in 2026?      │ │
│  └───────────────────────┘ │
│                             │
│  ── Options ──────────────── │
│  ┌───────────────────────┐ │
│  │ ☐ Option 1          +  │ │  ← TextField with delete/add
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ ☐ Option 2          +  │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ ☐ Option 3          +  │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ ☐ Option 4          +  │ │
│  └───────────────────────┘ │
│                             │
│  ── Advanced ────────────── │
│  ☐ Allow multiple answers   │  ← Switch (BrandPrimary)
│  ☐ Anonymous voting        │
│  Duration: [1 day ▾]        │  ← Dropdown
│                             │
│  ┌───────────────────────┐ │
│  │  Publish Poll          │ │  ← BsdcLightButton PRIMARY
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title + Publish button
2. **Question** — HeadlineMedium TextField
3. **Options** — Editable option fields with add/remove
4. **Advanced options** — Switches for multiple answers, anonymous voting, duration dropdown
5. **Publish** — Full-width PRIMARY button

**Legacy defect resolution**:
- Basic text boxes → structured option fields with clear add/remove affordances
- No visual hierarchy → section overline labels
- Cramped controls → 48dp touch targets on switches

---

### Screen 8 — Explore / Trending / Global Search

**Purpose**: Discover trending content, tags, and search globally.

**Layout**:
```
┌─────────────────────────────┐
│  ← Back   Search ────────🔍│  ← BsdcLightTopBar with search field
├─────────────────────────────┤
│  [Trending] [Tags] [Users]  │  ← Filter tabs
├─────────────────────────────┤
│  ── Trending Now ────────── │  ← Overline label
│  ┌───────────────────────┐ │
│  │ BsdcLightFeedCard     │ │  ← Trending posts
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ BsdcLightFeedCard     │ │
│  └───────────────────────┘ │
│                             │
│  ── Popular Tags ────────── │
│  ┌────┐ ┌────┐ ┌────┐ ┌────┐│
│  │#kt  │ │#js  │ │#go  │ │#py  ││  ← Tag chip grid (tone-paired)
│  └────┘ └────┘ └────┘ └────┘│
│                             │
│  ── Top Developers ───────── │
│  ┌───────────────────────┐ │
│  │  👤  Name  @handle  →  │ │  ← Developer row (avatar, name, handle, stats)
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Back button + search TextField in TopBar
2. **Filter tabs** — Trending / Tags / Users
3. **Trending posts** — BsdcLightFeedCard list
4. **Popular tags** — Tag chip grid (tone-paired)
5. **Top developers** — Developer rows with avatar, stats

**Legacy defect resolution**:
- No search → dedicated search field in TopBar
- Flat list → multi-section with clear overlays
- Broken tag pills → tone-paired chips with proper borders

---

## C. Gamification & AI (Screens 9–12)

### Screen 9 — Streak & Activity Hub (GitHub Heatmap)

**Purpose**: Display streak, contribution activity, and gamification stats.

**Layout**:
```
┌─────────────────────────────┐
│  Streak & Activity    ⚙     │  ← BsdcLightTopBar (fixes overlapping status bar)
├─────────────────────────────┤
│  ┌───────────────────────┐ │
│  │  🔥 36                 │ │  ← Hero stat card (BrandContainer bg, 12dp radius)
│  │  Day Streak            │ │      Large stat in JetBrains Mono
│  └───────────────────────┘ │
│                             │
│  ── Contribution Graph ──── │  ← Overline label
│  ┌───────────────────────┐ │
│  │  ████ ██████ ███████  │ │  ← GitHub-style contribution heatmap
│  │  ████████████████████  │ │     (53 weeks × 7 days grid)
│  │  ██████████████████████│ │     Colors: BrandDisabled → BrandPrimaryVariant
│  │  ███████████████████████│ │
│  │  Mon Tue Wed Thu Fri   │ │  ← Day labels (LabelXSmall, TextTertiary)
│  └───────────────────────┘ │
│                             │
│  ── Weekly Stats ────────── │
│  ┌──────┐ ┌──────┐ ┌──────┐│
│  │ 12   │ │ 48   │ │ 7    ││  ← Stat cards (Surface, 12dp radius)
│  │Posts  │ │Points │ │Badges││     Stat value = Monospace, label = LabelSmall
│  └──────┘ └──────┘ └──────┘│
│                             │
│  ── Recent Activity ─────── │
│  ┌───────────────────────┐ │
│  │ 📝 Posted "Kotlin     │ │  ← Activity row
│  │     async patterns"   │ │
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title + settings icon (fixes status bar overlap — proper statusBars inset)
2. **Streak hero** — BrandContainer card with large stat in JetBrains Mono (StatValue style)
3. **Contribution heatmap** — 53×7 grid, color scale from BrandDisabled (#CBD5E1) to BrandPrimary (#0F6B43)
4. **Weekly stats** — 3 stat cards (Surface, 12dp radius) with Monospace values
5. **Activity list** — Timeline-style activity rows

**Legacy defect resolution**:
- **Overlapping status bar text** → BsdcLightTopBar with WindowInsets.statusBars (primary fix)
- **Cramped layout** → generous section spacing (16dp between sections)
- **Flat stats** → Monospace stat values for technical feel

---

### Screen 10 — Mini AI Chat (with Trust Badge)

**Purpose**: In-app AI assistant with verified trust indicator.

**Layout**:
```
┌─────────────────────────────┐
│  AI Assistant     History   │  ← BsdcLightTopBar with history icon
├─────────────────────────────┤
│  ┌───────────────────────┐ │
│  │ 🤖 AI Assistant       │ │  ← Trust badge card (BrandContainer bg)
│  │ ✓ Verified by BSDC     │ │     Trust badge: Icons.Rounded.VerifiedUser in BrandPrimaryVariant
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ AI:                  │ │  ← AI response bubble (Surface, 16dp radius)
│  │ Here's how to use    │ │      BodyMedium text
│  │ Compose state…       │ │
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ You:                  │ │  ← User message bubble (BrandContainer bg, aligned right)
│  │ How do I manage       │ │
│  │ state?                │ │
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ 💬 Ask AI anything…   │ │  ← BsdcLightFloatingInputBar (fixes low-contrast send)
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title + history icon
2. **Trust badge** — Verified badge card at top (BrandContainer bg, VerifiedUser icon in BrandPrimaryVariant)
3. **Chat messages** — AI messages in Surface bubbles (left-aligned), user messages in BrandContainer bubbles (right-aligned)
4. **Input bar** — BsdcLightFloatingInputBar with high-contrast send button

**Legacy defect resolution**:
- **Low-contrast disabled send button** → BrandDisabled background for disabled state, BrandPrimary for active (fixes the core defect)
- **No trust indicator** → Verified badge with BrandPrimaryVariant icon
- **Cramped input** → 24dp pill geometry with imePadding

---

### Screen 11 — Badges Gallery (with Rarity Filters)

**Purpose**: Display earned badges with rarity-based filtering.

**Layout**:
```
┌─────────────────────────────┐
│  Badges    Filter ▾         │  ← BsdcLightTopBar with filter icon
├─────────────────────────────┤
│  [All] [Common] [Rare]     │  ← Rarity filter pills (spring animated)
│  [Epic] [Legendary] [Mythic]│
├─────────────────────────────┤
│  ── Earned (14/32) ──────── │  ← Overline label
│  ┌─────┐ ┌─────┐ ┌─────┐   │
│  │ 🏅  │ │ ⚡  │ │ 🏆  │   │  ← Badge tiles (2-column grid)
│  │Dagger│ │Spark │ │Champ │   │     Rare border = #8B5CF6 (Violet)
│  │ 25pts│ │ 10pts│ │100pts│   │     Common = #94A3B8
│  └─────┘ └─────┘ └─────┘   │
│  ┌─────┐ ┌─────┐           │
│  │ 🛡️  │ │ 🌟  │           │
│  │Guard │ │Star  │          │
│  │ 50pts│ │ 15pts│          │
│  └─────┘ └─────┘           │
│                             │
│  ── Locked (18) ─────────── │
│  ┌─────┐ ┌─────┐           │
│  │ 🔒  │ │ 🔒  │           │  ← Locked badges (SurfaceVariant, 50% alpha)
│  │???   │ │???   │          │
│  └─────┘ └─────┘           │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title + filter dropdown icon
2. **Rarity filter** — Horizontal pill selector (All/Common/Rare/Epic/Legendary/Mythic)
3. **Earned section** — 2-column badge tile grid
4. **Badge tiles** — Surface card with rarity-colored border (Common=Slate, Rare=Violet, Epic=Teal, Legendary=Amber, Mythic=Rose)
5. **Locked section** — 50% alpha tiles with lock icon

**Legacy defect resolution**:
- **Cramped badges** → 2-column grid with 8dp spacing, 100dp+ tile width
- **No rarity distinction** → rarity-colored borders per badge tier
- **Overlapping status bar** → BsdcLightTopBar with proper insets

---

### Screen 12 — Badge Detail & Progress

**Purpose**: Individual badge detail with progress tracking.

**Layout**:
```
┌─────────────────────────────┐
│  ← Back                    │  ← BsdcLightBackButton
├─────────────────────────────┤
│                              │
│      ┌───────────┐          │
│      │   🏆      │          │  ← Large badge icon (80dp, on BrandContainer circle)
│      └───────────┘          │
│                             │
│  Champion Badge             │  ← HeadlineMedium
│  Earned 5 days ago          │  ← BodySmall, TextSecondary
│                             │
│  ┌───────────────────────┐ │
│  │ Rarity: Legendary 🟡   │ │  ← Rarity pill (Amber for Legendary)
│  └───────────────────────┘ │
│                             │
│  ── Progress ─────────────── │
│  ████████████████░░░ 80%    │  ← Progress bar (BrandPrimary fill)
│  800 / 1000 points         │  ← Stats in Monospace
│                             │
│  ── How to Earn ──────────── │
│  1. Publish 50 articles     │  ← Step list
│  2. Get 500 reactions       │
│  3. Maintain 30-day streak  │
│                             │
│  ── Recent Earners ───────── │
│  ┌───────────────────────┐ │
│  │ 👤 @dev1 earned 3d ago │ │
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **Back button** — BsdcLightBackButton (fixes cramped back button)
2. **Badge icon** — Large 80dp on BrandContainer circular background
3. **Title** — HeadlineMedium + metadata
4. **Rarity pill** — Tone-paired chip (Amber for Legendary)
5. **Progress bar** — BrandPrimary fill on SurfaceVariant track
6. **Steps** — Numbered list
7. **Earners** — List of recent earners

**Legacy defect resolution**:
- **Cramped back button** → 40dp circular BsdcLightBackButton
- **No progress visualization** → animated progress bar with Monospace percentage
- **Flat layout** → clear visual hierarchy with section overlays

---

## D. Jobs / Marketplace / OSS (Screens 13–16)

### Screen 13 — Jobs Board

**Purpose**: Browse developer job opportunities.

**Layout**:
```
┌─────────────────────────────┐
│  Jobs    🔎 Search  ⚙      │  ← BsdcLightTopBar with search & filter
├─────────────────────────────┤
│  [All] [Remote] [Local]    │  ← Filter pills
│  [Full-time] [Contract]    │
├─────────────────────────────┤
│  ┌───────────────────────┐ │
│  │ Senior Android Engineer│ │  ← Job card (Surface, 22dp radius)
│  │ @company · Remote      │ │     Company logo, title, location, salary
│  │ 💰 180k-250k · 📍 Remote│ │     Salary in Monospace
│  │ [Kotlin] [Compose] [M3]│ │     Skill tags (tone-paired)
│  │ 👤 12 applicants     → │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ Backend Developer      │ │
│  │ @company · Dhaka       │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ DevOps Engineer         │ │
│  │ @company · Remote      │ │
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title + search + filter icons
2. **Filter pills** — Horizontal scrollable (All/Remote/Local/Full-time/Contract)
3. **Job cards** — BsdcLightFeedCard variants with company logo, salary (Monospace), skill tags
4. **Apply button** — OUTLINED button within card

**Legacy defect resolution**:
- **Broken "You posted this role" pill outlines** → proper Surface-based pill with hairline border
- **Low contrast salary** → Monospace stat with TextPrimary
- **Flat cards** → 2dp elevation + hairline border

---

### Screen 14 — Job Detail & Applicant Manager

**Purpose**: View job details and manage applications.

**Layout**:
```
┌─────────────────────────────┐
│  ← Back          📋 👥     │  ← BsdcLightTopBar (apply list, applicants icons)
├─────────────────────────────┤
│  Senior Android Engineer    │  ← HeadlineMedium
│  @company · Remote          │  ← TextSecondary
│                             │
│  ┌───────────────────────┐ │
│  │ 💰 180k-250k  📍Remote  │ │  ← Stat row (Monospace values)
│  │ ⏰ Full-time  📅 Posted │ │
│  └───────────────────────┘ │
│                             │
│  ── About the role ───────── │
│  Body text describing the   │
│  role and responsibilities  │
│                             │
│  ── Requirements ─────────── │
│  • 5+ years Android dev     │  ← Bullet list
│  • Compose expertise        │
│  • Kotlin coroutines        │
│                             │
│  ── Skills ───────────────── │
│  [Kotlin] [Compose] [M3]    │  ← Tag chips
│                             │
│  ┌───────────────────────┐ │
│  │  Apply Now             │ │  ← BsdcLightButton PRIMARY (full width)
│  └───────────────────────┘ │
│                             │
│  ── Applicants (12) ─────── │
│  ┌───────────────────────┐ │
│  │ 👤 @applicant · 3d ago │ │  ← Applicant row
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Back + applicant list + applicant manager icons
2. **Job title** — HeadlineMedium + company/location
3. **Stat row** — Salary, type, posted date (Monospace values)
4. **About** — Body text
5. **Requirements** — Bullet list
6. **Skills** — Tag chips
7. **Apply** — Full-width PRIMARY button
8. **Applicants** — List of applicants

**Legacy defect resolution**:
- **Broken pill outlines** → proper tag chips with hairline borders
- **No applicant management** → dedicated applicants section with clear rows
- **Cramped back** → BsdcLightBackButton with 40dp touch target

---

### Screen 15 — Open-Source Project Showcase

**Purpose**: Discover and showcase open-source projects.

**Layout**:
```
┌─────────────────────────────┐
│  Open Source    🔍  ⚙      │  ← BsdcLightTopBar
├─────────────────────────────┤
│  [Featured] [Trending]     │  ← Filter tabs
│  [By BSDC] [Stars]         │
├─────────────────────────────┤
│  ┌───────────────────────┐ │
│  │ 📦 Project Name       │ │  ← OSS project card
│  │ @owner · ⭐ 1.2k       │ │     Star count in Monospace
│  │ A modern compose lib   │ │
│  │ [Kotlin] [Compose]     │ │     Language tags
│  │ 👁 8k  🍴 200         │ │     Stars/Forks in Monospace
│  │ Star     Watch    →    │ │     Star/Watch buttons
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ 📦 Another Project     │ │
│  │ @owner · ⭐ 3.4k       │ │
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title + search + settings
2. **Filter tabs** — Featured/Trending/By BSDC/Stars
3. **Project cards** — Surface cards with repo icon, name, owner, star count (Monospace), language tags
4. **Actions** — Star, Watch, Visit buttons

**Legacy defect resolution**:
- **No visual hierarchy** → star counts in Monospace for technical feel
- **Broken tag pills** → tone-paired language chips
- **Flat cards** → 2dp elevation + hairline borders

---

### Screen 16 — Developer Marketplace

**Purpose**: Browse developer services, skills, and talent.

**Layout**:
```
┌─────────────────────────────┐
│  Marketplace    🔍  ⚙      │  ← BsdcLightTopBar
├─────────────────────────────┤
│  [Services] [Skills]       │  ← Filter tabs
│  [Talent] [Promoted]       │
├─────────────────────────────┤
│  ── Featured Services ──────│
│  ┌───────┐ ┌───────┐ ┌──────────┐
│  │ 🎨 UI │ │ 🔧 API │ │ 📝 Code  │  ← Service tiles (3-column grid)
│  │Design  │ │Review  │ │Audit     │     Service icon on BrandContainer
│  │ ৳5k    │ │ ৳3k    │ │ ৳8k      │     Price in Monospace
│  └───────┘ └───────┘ └──────────┘
│                             │
│  ── Top Skills ───────────── │
│  [Kotlin] [Flutter] [React] │  ← Skill tag cloud
│  [Go] [Python] [DevOps]     │
│                             │
│  ── Available Talent ─────── │
│  ┌───────────────────────┐ │
│  │ 👤 @dev  · Mobile     │ │  ← Developer card
│  │   Bangalore · ⭐ 4.8   │ │     Rating in Monospace
│  │   [Kotlin] [Flutter]   │ │
│  │   Contact               │ │
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title + search + settings
2. **Filter tabs** — Services/Skills/Talent/Promoted
3. **Service tiles** — 3-column grid with icon, name, price (Monospace)
4. **Skill tags** — Tag chip cloud (tone-paired)
5. **Talent cards** — Developer cards with rating, location, skills

**Legacy defect resolution**:
- **No visual hierarchy** → section overlays with clear labels
- **Broken price pills** → Monospace prices on Surface tiles
- **Flat layout** → 3-column grid with proper spacing

---

## E. Communities / Messaging / Profile (Screens 17–22)

### Screen 17 — Communities Directory

**Purpose**: Browse and discover developer communities.

**Layout**:
```
┌─────────────────────────────┐
│  Communities    🔍  ⚙      │  ← BsdcLightTopBar
├─────────────────────────────┤
│  [All] [Tech] [Design]     │  ← Category filter pills
│  [DevOps] [Mobile]         │
├─────────────────────────────┤
│  ── Suggested for You ───── │
│  ┌───────────────────────┐ │
│  │ 🌐 Android Developers  │ │  ← Community card
│  │ 12.5k members · 480   │ │     Member count in Monospace
│  │ active today           │ │
│  │ [Kotlin] [Compose]     │ │
│  │ Join                   │ │  ← OUTLINED button
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ 🌐 Web Dev Bangladesh  │ │
│  │ 8.2k members           │ │
│  └───────────────────────┘ │
│                             │
│  ── My Communities (3) ─── │
│  ┌───────────────────────┐ │
│  │ 🌐 Kotlin Bangladesh  │ │
│  │ 2.1k members           │ │
│  │ Visit                   │ │
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title + search + settings
2. **Category filters** — Horizontal pills
3. **Suggested communities** — Cards with member count (Monospace), activity, skill tags
4. **My communities** — Joined community cards

**Legacy defect resolution**:
- **No visual hierarchy** → clear "Suggested" and "My" section labels
- **Broken member count pills** → Monospace member counts
- **Flat cards** → 2dp elevation + hairline borders

---

### Screen 18 — Group Workspace & Channels

**Purpose**: Group workspace with channel list and group chat.

**Layout**:
```
┌─────────────────────────────┐
│  Android Developers   ⚙    │  ← BsdcLightTopBar (group name)
├─────────────────────────────┤
│  📊 12.5k members · 480    │  ← Group stats (Monospace)
│  active today              │
├─────────────────────────────┤
│  ── Channels ─────────────── │  ← Overline label
│  ┌───────────────────────┐ │
│  │ # general        💬 32  │ │  ← Channel row (unread count badge)
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ # kotlin-help   💬 15  │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ # job-board     💬 48  │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ # show-and-tell 💬   7  │ │
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ + New Channel           │ │  ← TextButton (add channel)
│  └───────────────────────┘ │
│                             │
│  ── Members (12.5k) ─────── │
│  ┌───────────────────────┐ │
│  │ 👤 @admin  · Admin    │ │  ← Member rows
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Group name + settings
2. **Group stats** — Member count + active count (Monospace)
3. **Channels** — List with unread badges
4. **Add channel** — TextButton
5. **Members** — Member list

**Legacy defect resolution**:
- **Cramped group layout** → clear section overlays
- **Broken unread pills** → proper Badge component with BrandPrimary count
- **Overlapping status bar** → BsdcLightTopBar with proper insets

---

### Screen 19 — DMs / Inbox

**Purpose**: Direct message inbox with conversation list.

**Layout**:
```
┌─────────────────────────────┐
│  Messages      🔍  🏷       │  ← BsdcLightTopBar with search + archive
├─────────────────────────────┤
│  ┌───────────────────────┐ │
│  │ 👤 @dev  · 3 messages  │ │  ← Conversation row (avatar, name, preview)
│  │ "Let's discuss the API" │ │     Preview in TextSecondary
│  │ 2m ago           💬 2  │ │     Timestamp + unread badge
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ 👤 @company · 1 message │ │
│  │ "Interview scheduled"  │ │
│  │ 1h ago               │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ 👤 @mentor · 5 messages │ │
│  │ "Great work on the PR!" │ │
│  │ 3h ago           💬 5  │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ 👤 @friend · 2 messages │ │
│  │ "Thanks for the help"   │ │
│  │ 5h ago               │ │
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title + search + archive
2. **Conversation rows** — Avatar, name, preview, timestamp, unread badge
3. **Active state** — Selected conversation has BrandContainer background

**Legacy defect resolution**:
- **No unread indication** → BrandPrimary badge with count
- **Flat list** → 2dp elevation + hairline borders on rows
- **Low contrast preview** → TextSecondary for previews

---

### Screen 20 — 1-on-1 & Group Chat

**Purpose**: Full chat conversation view.

**Layout**:
```
┌─────────────────────────────┐
│  ← Back  @dev     📞 📎    │  ← BsdcLightTopBar (call, attachment icons)
├─────────────────────────────┤
│                             │
│  ┌───────────────────────┐ │
│  │ AI: Verified Developer │ │  ← Chat header chip (if AI)
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ @dev:                  │ │  ← Sender message bubble (BrandContainer, right)
│  │ Hey, how's the project │ │
│  │ going?                 │ │
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ You:                   │ │  ← Recipient message bubble (Surface, left)
│  │ Pretty good! Just      │ │
│  │ shipped the redesign.  │ │
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ @dev:                   │ │
│  │ Nice! Let's review     │ │
│  │ the PR tomorrow.        │ │
│  └───────────────────────┘ │
│                             │
│  ┌───────────────────────┐ │
│  │ 💬 Type a message…     │ │  ← BsdcLightFloatingInputBar (24dp pill)
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Back + name + call/attachment icons
2. **Message bubbles** — Sender = BrandContainer bg (right-aligned), Recipient = Surface bg (left-aligned)
3. **Input bar** — BsdcLightFloatingInputBar with 24dp pill, imePadding

**Legacy defect resolution**:
- **Low-contrast send button** → BrandPrimary when active, BrandDisabled when empty
- **Cramped input** → 24dp pill geometry with attachment triggers
- **Flat bubbles** → Surface/BrandContainer differentiation for sender/recipient

---

### Screen 21 — Notifications Center

**Purpose**: Unified notifications hub with grouped notifications.

**Layout**:
```
┌─────────────────────────────┐
│  Notifications    ⋯         │  ← BsdcLightTopBar with settings
├─────────────────────────────┤
│  [All] [Mentions] [Likes]  │  ← Filter tabs
│  [Comments] [System]        │
├─────────────────────────────┤
│  ── Today ───────────────── │  ← Date separator (LabelSmall, TextTertiary)
│  ┌───────────────────────┐ │
│  │ 👤 @dev liked your     │ │  ← Notification row (avatar, text, time)
│  │ post "Kotlin patterns" │ │
│  │ 2m ago                 │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ 💬 @company commented:  │ │
│  │ "Great insights!"      │ │
│  │ 15m ago                │ │
│  └───────────────────────┘ │
│  ┌───────────────────────┐ │
│  │ ⭐ @mentor bookmarked  │ │
│  │ your article           │ │
│  │ 1h ago                 │ │
│  └───────────────────────┘ │
│                             │
│  ── Yesterday ───────────── │
│  ┌───────────────────────┐ │
│  │ 🎯 You earned the      │ │  ← Badge earned notification
│  │ "Dagger" badge!        │ │     Badge icon on BrandContainer
│  │ Yesterday               │ │
│  └───────────────────────┘ │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Title + settings
2. **Filter tabs** — All/Mentions/Likes/Comments/System
3. **Date separators** — LabelSmall, TextTertiary
4. **Notification rows** — Avatar, action text, time, icon
5. **Badge earned** — Special row with badge icon on BrandContainer

**Legacy defect resolution**:
- **No visual grouping** → date separators for time grouping
- **Flat notifications** → avatar + icon + action text hierarchy
- **Broken action pills** → proper Surface rows with hairline borders

---

### Screen 22 — Developer Profile & Settings

**Purpose**: User profile with stats, badges, and settings.

**Layout**:
```
┌─────────────────────────────┐
│  ← Back          ⚙          │  ← BsdcLightTopBar
├─────────────────────────────┤
│  ┌───────────────────────┐ │
│  │ 👤                     │ │  ← Profile header card (Surface, 22dp radius)
│  │ @developer             │ │     Avatar (80dp on BrandContainer circle)
│  │ Full Name              │ │     Name in HeadlineMedium
│  │ ✓ Verified Developer   │ │     Verified badge in BrandPrimaryVariant
│  │ Senior Android Engineer │ │     Role in TextSecondary
│  └───────────────────────┘ │
│                             │
│  ┌────────┐ ┌────────┐ ┌────────┐│
│  │  128   │ │  48    │ │  14    ││  ← Stat row (Monospace values)
│  │ Posts   │ │ Streak │ │ Badges  ││     StatLabel below each
│  └────────┘ └────────┘ └────────┘│
│                             │
│  ── Skills ───────────────── │
│  [Kotlin] [Compose] [M3]    │  ← Skill tags (tone-paired)
│  [Coroutines] [Room] [Hilt] │
│                             │
│  ── Badges (14) ─────────── │
│  ┌─────┐ ┌─────┐ ┌─────┐   │
│  │ 🏅  │ │ ⚡  │ │ 🏆  │   │  ← Badge grid (2-column)
│  └─────┘ └─────┘ └─────┘   │
│                             │
│  ── Settings ─────────────── │
│  👤 Edit Profile             │  ← Setting rows (Surface, with chevron)
│  🔔 Notification Preferences │
│  🎨 Theme & Appearance       │
│  🌐 Language                 │
│  🔐 Privacy & Security       │
│  ℹ️ About BSDC               │
└─────────────────────────────┘
```

**Hierarchy**:
1. **TopBar** — Back + settings gear
2. **Profile header** — Avatar, name, verified badge, role
3. **Stat row** — Posts, Streak, Badges (Monospace values)
4. **Skills** — Tag chip cloud
5. **Badges** — 2-column grid
6. **Settings** — List rows with chevron icons

**Legacy defect resolution**:
- **Cramped profile** → generous header card with 22dp radius
- **No visual hierarchy** → clear section overlays (Skills, Badges, Settings)
- **Flat stats** → Monospace values for technical feel
- **Broken badge pills** → proper badge grid with rarity borders

---

## Summary: Legacy Defect → Resolution Matrix

| Legacy Defect | Screens Affected | Resolution | Component |
|---------------|------------------|------------|-----------|
| Overlapping status bar text | 9, 11, 18, 22 | `WindowInsets.statusBars` in TopBar | `BsdcLightTopBar` |
| Cramped back buttons | 2, 3, 5, 12, 14, 20, 22 | 40dp circular with haptic feedback | `BsdcLightBackButton` |
| Broken/empty pill outlines | 13, 14, 15, 16, 17, 22 | Surface-based chips with 1dp borders | `BsdcLightTagChip`, `BsdcLightButton` |
| Low-contrast disabled send button | 10, 20 | BrandDisabled vs BrandPrimary | `BsdcLightFloatingInputBar` |
| Basic text boxes | 6, 7, 10, 20 | Structured toolbar + floating input | `BsdcLightMarkdownEditor`, `BsdcLightFloatingInputBar` |
| No markdown preview | 5, 6 | Edit/Preview toggle with live rendering | `BsdcLightMarkdownEditor` |
| No syntax highlighting | 5, 6 | GitHub-Dark-inspired code tokens | `BsdcLightCodeBlock` |
| Flat cards | All | 2dp elevation + hairline borders | `BsdcLightFeedCard` |
| Dense green surfaces | All | Canvas `#F8FAFC` + white cards | `BsdcLightColorTokens` |
| No spring animations | 1, 4, 11 | Spring-animated indicators & transitions | `BsdcLightBottomNav`, tab selector |
| No skeleton loaders | 4, 8, 13, 19 | Shimmer skeleton cards | `BsdcLightSkeletonCard` |
| No rarity distinction | 11, 12, 22 | Rarity-colored borders (5 tiers) | `BsdcLightColorTokens.rarity` |
| Low-contrast metadata | All | TextSecondary for metadata, TextPrimary for content | `BsdcLightTypography` |

---

## Component Architecture Summary

All 22 screens build from these canonical components in `BsdcLightComponents.kt`:

| Component | Purpose | Key Specs |
|-----------|---------|-----------|
| `BsdcLightTopBar` | Standardized top bar | 40dp back, statusBars inset, subtitle support |
| `BsdcLightBackButton` | Circular back button | 40dp, 1dp border, haptic feedback |
| `BsdcLightBottomNav` | 5-tab bottom nav | M3 NavigationBar, badges, spring indicator |
| `BsdcLightFeedCard` | Content card | 22dp radius, 2dp elevation, tag chips, reactions |
| `BsdcLightMarkdownEditor` | Full editor | Sticky toolbar, Edit/Preview toggle, code blocks |
| `BsdcLightFloatingInputBar` | Composer input | 24dp pill, attachment triggers, high-contrast send |
| `BsdcLightCodeBlock` | Syntax-highlighted code | Dark bg, language label, copy button, line numbers |
| `BsdcLightButton` | 4-variant button system | PRIMARY/SECONDARY/OUTLINED/TEXT, 12dp radius |
| `BsdcLightSkeletonCard` | Shimmer loader | SurfaceVariant shimmer, card geometry |

---

*Design system files: `core/designsystem/BsdcLightColorTokens.kt`, `BsdcLightTypography.kt`, `BsdcLightTheme.kt`, `BsdcLightComponents.kt`*
