import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { createBrowserRouter, Navigate, RouterProvider, useParams } from 'react-router-dom';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { RequireGuest } from '@/components/auth/RequireGuest';
import { AppShell } from '@/components/layout/AppShell';
import { PageSkeleton } from '@/design-system';
import { profilePath, ROUTES } from '@/lib/site';
import RouteErrorBoundary from '@/routes/RouteErrorBoundary';

/* Route-level code splitting keeps the initial bundle small. */
const HomePage = lazy(() => import('@/routes/HomePage'));
const AboutPage = lazy(() => import('@/routes/AboutPage'));
const GuidelinesPage = lazy(() => import('@/routes/GuidelinesPage'));
const PrivacyPage = lazy(() => import('@/routes/PrivacyPage'));
const TermsPage = lazy(() => import('@/routes/TermsPage'));
const AccountDeletionPage = lazy(() => import('@/routes/AccountDeletionPage'));
const ContactPage = lazy(() => import('@/routes/ContactPage'));
const NotFoundPage = lazy(() => import('@/routes/NotFoundPage'));
const LoginPage = lazy(() => import('@/routes/auth/LoginPage'));
const SignupPage = lazy(() => import('@/routes/auth/SignupPage'));
const ResetPasswordPage = lazy(() => import('@/routes/auth/ResetPasswordPage'));
const VerifyEmailPage = lazy(() => import('@/routes/auth/VerifyEmailPage'));
const OnboardingPage = lazy(() => import('@/routes/OnboardingPage'));
const ProfilePage = lazy(() => import('@/routes/ProfilePage'));
const SettingsPage = lazy(() => import('@/routes/SettingsPage'));
const ComposePage = lazy(() => import('@/routes/ComposePage'));
const PostPage = lazy(() => import('@/routes/PostPage'));
const TagPage = lazy(() => import('@/routes/TagPage'));
const TagsPage = lazy(() => import('@/routes/TagsPage'));
const NotificationsPage = lazy(() => import('@/routes/NotificationsPage'));
const TrashPage = lazy(() => import('./routes/TrashPage'));
const BookmarksPage = lazy(() => import('@/routes/BookmarksPage'));
const MessagesPage = lazy(() => import('@/routes/MessagesPage'));
const GroupsPage = lazy(() => import('@/routes/GroupsPage'));
const CreatePage = lazy(() => import('@/routes/CreatePage'));
const GroupPage = lazy(() => import('@/routes/GroupPage'));
const ChannelPage = lazy(() => import('@/routes/ChannelPage'));
const EventsPage = lazy(() => import('@/routes/EventsPage'));
const EventPage = lazy(() => import('@/routes/EventPage'));
const JobsPage = lazy(() => import('@/routes/JobsPage'));
const JobPage = lazy(() => import('@/routes/JobPage'));
const FreelancePage = lazy(() => import('@/routes/FreelancePage'));
const GigPage = lazy(() => import('@/routes/GigPage'));
const GigProposalsPage = lazy(() => import('@/routes/GigProposalsPage'));
const JobApplicationsPage = lazy(() => import('@/routes/JobApplicationsPage'));
const MyJobApplicationsPage = lazy(() => import('@/routes/MyJobApplicationsPage'));
const AdminAdsPage = lazy(() => import('@/routes/AdminAdsPage'));
const ProjectsPage = lazy(() => import('@/routes/ProjectsPage'));
const ProjectPage = lazy(() => import('@/routes/ProjectPage'));
const ProjectEditPage = lazy(() => import('@/routes/ProjectEditPage'));
const PlaygroundPage = lazy(() => import('@/routes/PlaygroundPage'));
const SearchPage = lazy(() => import('@/routes/SearchPage'));
const AdsPage = lazy(() => import('@/routes/AdsPage'));
const AdminPage = lazy(() => import('@/routes/AdminPage'));
const AdminPluginsPage = lazy(() => import('@/routes/AdminPluginsPage'));
const AdminAnalyticsPage = lazy(() => import('@/routes/AdminAnalyticsPage'));
const AdminReportsPage = lazy(() => import('@/routes/AdminReportsPage'));
const AdminModerationPage = lazy(() => import('@/routes/AdminModerationPage'));
const UserModerationPage = lazy(() => import('@/routes/UserModerationPage'));
const AdminPeoplePage = lazy(() => import('@/routes/AdminPeoplePage'));
const ShopApplyPage = lazy(() => import('@/routes/ShopApplyPage'));
const VendorConsolePage = lazy(() => import('@/routes/VendorConsolePage'));
const AdminMarketplacePage = lazy(() => import('@/routes/AdminMarketplacePage'));
const MarketplacePage = lazy(() => import('@/routes/MarketplacePage'));
const MarketShopPage = lazy(() => import('@/routes/MarketShopPage'));
const MarketVendorDetailsPage = lazy(() => import('@/routes/MarketVendorDetailsPage'));
const MarketProductPage = lazy(() => import('@/routes/MarketProductPage'));
const MarketCartPage = lazy(() => import('@/routes/MarketCartPage'));
const MarketCheckoutPage = lazy(() => import('@/routes/MarketCheckoutPage'));
const MarketOrdersPage = lazy(() => import('@/routes/MarketOrdersPage'));
const LearnPage = lazy(() => import('@/routes/LearnPage'));
const TipsPage = lazy(() => import('@/routes/TipsPage'));
const TipPage = lazy(() => import('@/routes/TipPage'));
const CoursePage = lazy(() => import('@/routes/CoursePage'));
const GalleryPage = lazy(() => import('@/routes/GalleryPage'));
const SavedOpportunitiesPage = lazy(() => import('@/routes/SavedOpportunitiesPage'));
const VerifyCertificatePage = lazy(() => import('@/routes/VerifyCertificatePage'));
const NoticesPage = lazy(() => import('@/routes/NoticesPage'));
const NewsHubPage = lazy(() => import('@/routes/NewsHubPage'));
const SystemCheckPage = lazy(() => import('@/routes/SystemCheckPage'));
const AccessRestrictedPage = lazy(() => import('@/routes/AccessRestrictedPage'));

// The paid verified badge. Three visibility tiers: the ladder and the answers
// are public, the member's own badge is behind sign-in, and the queue is behind
// `badge.review` — which the database checks again on every call.
const BadgeOfferPage = lazy(() => import('@/routes/BadgeOfferPage'));
const BadgeHelpPage = lazy(() => import('@/routes/BadgeHelpPage'));
const BadgeApplyPage = lazy(() => import('@/routes/BadgeApplyPage'));
const BadgeStatusPage = lazy(() => import('@/routes/BadgeStatusPage'));
const BadgeHistoryPage = lazy(() => import('@/routes/BadgeHistoryPage'));
const BadgeRenewPage = lazy(() => import('@/routes/BadgeRenewPage'));
const BadgeAnalyticsPage = lazy(() => import('@/routes/BadgeAnalyticsPage'));
const BadgesPage = lazy(() => import('@/routes/BadgesPage'));
const MiniAIPage = lazy(() => import('@/routes/MiniAIPage'));
const StreakPage = lazy(() => import('@/routes/StreakPage'));
const BadgeDetailPage = lazy(() => import('@/routes/BadgeDetailPage'));
const LeaderboardPage = lazy(() => import('@/routes/LeaderboardPage'));
const DigestPage = lazy(() => import('@/routes/DigestPage'));
const AdminBadgePage = lazy(() => import('@/routes/AdminBadgePage'));
const AdminBadgeReviewPage = lazy(() => import('@/routes/AdminBadgeReviewPage'));
const AdminBadgeStatsPage = lazy(() => import('@/routes/AdminBadgeStatsPage'));

function Loader() {
  const { t } = useTranslation();
  return <PageSkeleton label={t('common.loading')} />;
}

function withSuspense(element: JSX.Element): JSX.Element {
  return <Suspense fallback={<Loader />}>{element}</Suspense>;
}

function LegacyProfileUidRedirect() {
  const { uid = '' } = useParams();
  return <Navigate to={profilePath('', uid)} replace />;
}

const router = createBrowserRouter([
  {
    path: '/access-restricted',
    element: withSuspense(<AccessRestrictedPage />),
    errorElement: <RouteErrorBoundary />,
  },
  {
    element: <AppShell />,
    errorElement: <RouteErrorBoundary />,
    children: [
      { path: ROUTES.home, element: withSuspense(<HomePage />) },
      { path: ROUTES.about, element: withSuspense(<AboutPage />) },
      { path: ROUTES.guidelines, element: withSuspense(<GuidelinesPage />) },
      { path: ROUTES.privacy, element: withSuspense(<PrivacyPage />) },
      { path: ROUTES.terms, element: withSuspense(<TermsPage />) },
      { path: ROUTES.accountDeletion, element: withSuspense(<AccountDeletionPage />) },
      { path: ROUTES.contact, element: withSuspense(<ContactPage />) },
      { path: ROUTES.systemCheck, element: withSuspense(<SystemCheckPage />) },

      // Guests only: a signed-in member is sent back to the home page.
      {
        element: <RequireGuest />,
        children: [
          { path: ROUTES.login, element: withSuspense(<LoginPage />) },
          { path: ROUTES.signup, element: withSuspense(<SignupPage />) },
          { path: ROUTES.reset, element: withSuspense(<ResetPasswordPage />) },
        ],
      },

      // Members only: guests are redirected to sign in and returned here.
      {
        element: <RequireAuth />,
        children: [
          { path: ROUTES.verify, element: withSuspense(<VerifyEmailPage />) },
          { path: ROUTES.onboarding, element: withSuspense(<OnboardingPage />) },
          // Settings is eight panels, each with its own address. This one
          // redirect keeps every link written before that change working.
          { path: ROUTES.settings, element: <Navigate to={ROUTES.settingsAccount} replace /> },
          {
            path: `${ROUTES.settings}/:panel`,
            element: withSuspense(<SettingsPage />),
          },
          { path: ROUTES.compose, element: withSuspense(<ComposePage />) },
          // The one door for adding to a directory: an event, a job, a gig, a
          // project, a group. Each table already had a policy for its author;
          // what was missing was the form.
          { path: ROUTES.create, element: withSuspense(<CreatePage />) },
          // The owner's editor for a published project. Membership is required
          // to reach it and ownership is checked again inside, because a
          // stranger who arrives from a shared link should be told plainly
          // rather than handed a form that refuses on submit.
          {
            path: `${ROUTES.projects}/:slug/edit`,
            element: withSuspense(<ProjectEditPage />),
          },
          // The same composer, opened on an existing post. The page loads the
          // post and refuses to show it to anybody but its author, and the
          // database refuses the write besides.
          { path: `${ROUTES.compose}/:postId`, element: withSuspense(<ComposePage />) },
          { path: ROUTES.notifications, element: withSuspense(<NotificationsPage />) },
          { path: ROUTES.miniAi, element: withSuspense(<MiniAIPage />) },
          { path: ROUTES.streak, element: withSuspense(<StreakPage />) },
          { path: ROUTES.userModeration, element: withSuspense(<UserModerationPage />) },
          {
            path: `${ROUTES.userModeration}/:date/:id`,
            element: withSuspense(<UserModerationPage />),
          },
          { path: ROUTES.myJobApplications, element: withSuspense(<MyJobApplicationsPage />) },
          { path: ROUTES.bookmarks, element: withSuspense(<BookmarksPage />) },
          { path: ROUTES.trash, element: withSuspense(<TrashPage />) },
          { path: ROUTES.gallery, element: withSuspense(<GalleryPage />) },
          { path: ROUTES.saved, element: withSuspense(<SavedOpportunitiesPage />) },
          { path: ROUTES.messages, element: withSuspense(<MessagesPage />) },
          { path: '/messages/:id', element: withSuspense(<MessagesPage />) },

          // The member's own badge: what they bought, what it is worth, and the
          // analytics that come with it. Each page also checks the session itself,
          // so a guard change cannot silently expose somebody's NID receipts.
          { path: ROUTES.badgeApply, element: withSuspense(<BadgeApplyPage />) },
          { path: ROUTES.badgeStatus, element: withSuspense(<BadgeStatusPage />) },
          { path: ROUTES.badgeHistory, element: withSuspense(<BadgeHistoryPage />) },
          { path: ROUTES.badgeRenew, element: withSuspense(<BadgeRenewPage />) },
          { path: ROUTES.badgeAnalytics, element: withSuspense(<BadgeAnalyticsPage />) },

          // Vendor console. Ownership is enforced again in the database.
          { path: ROUTES.ads, element: withSuspense(<AdsPage />) },

          // Moderation is a first-class destination for authorised staff. Keep the
          // former admin URL working as a canonical redirect.
          { path: ROUTES.moderation, element: withSuspense(<AdminModerationPage />) },
          { path: ROUTES.adminModeration, element: <Navigate to={ROUTES.moderation} replace /> },

          // Admin. Every surface re-checks its permission in the database.
          { path: ROUTES.admin, element: withSuspense(<AdminPage />) },
          { path: ROUTES.adminPlugins, element: withSuspense(<AdminPluginsPage />) },
          { path: ROUTES.adminAnalytics, element: withSuspense(<AdminAnalyticsPage />) },
          { path: ROUTES.adminReports, element: withSuspense(<AdminReportsPage />) },
          { path: ROUTES.adminPeople, element: withSuspense(<AdminPeoplePage />) },
          // The open-store vendor pages were retired for cash-on-delivery marketplace sales (0100).
          { path: ROUTES.vendor, element: <Navigate to={ROUTES.vendorConsole} replace /> },
          { path: '/vendor/products', element: <Navigate to={ROUTES.vendorConsole} replace /> },
          { path: ROUTES.vendorApply, element: withSuspense(<ShopApplyPage />) },
          { path: ROUTES.vendorConsole, element: withSuspense(<VendorConsolePage />) },
          { path: ROUTES.adminMarketplace, element: withSuspense(<AdminMarketplacePage />) },
          { path: ROUTES.adminAds, element: withSuspense(<AdminAdsPage />) },
          // Badge review. Its own queue rather than a tab on the ads one: the
          // permission is different (`badge.review` vs `advertising.review`), and
          // this is the only screen that shows an NID number.
          { path: ROUTES.adminBadge, element: withSuspense(<AdminBadgePage />) },
          {
            path: `${ROUTES.adminBadgeReview}/:id`,
            element: withSuspense(<AdminBadgeReviewPage />),
          },
          { path: ROUTES.adminBadgeStats, element: withSuspense(<AdminBadgeStatsPage />) },
          { path: ROUTES.marketCart, element: withSuspense(<MarketCartPage />) },
          { path: '/marketplace/checkout/:slug', element: withSuspense(<MarketCheckoutPage />) },
          { path: ROUTES.marketOrders, element: withSuspense(<MarketOrdersPage />) },
          { path: '/vendor/orders', element: <Navigate to={ROUTES.vendorConsole} replace /> },
          // Vendors are paid by the customer in cash on delivery. There are no platform payouts.
          { path: '/vendor/payouts', element: <Navigate to={ROUTES.vendorConsole} replace /> },
        ],
      },

      // The marketplace catalogue is public: shops and products are for anybody to
      // browse, and crawlers index them. Only the cart, checkout and orders are private.
      { path: ROUTES.market, element: withSuspense(<MarketplacePage />) },
      { path: '/marketplace/shop/:slug', element: withSuspense(<MarketShopPage />) },
      { path: '/marketplace/vendor/:slug', element: withSuspense(<MarketVendorDetailsPage />) },
      { path: '/marketplace/product/:id', element: withSuspense(<MarketProductPage />) },

      // Communities are public surfaces; privacy is enforced by the database.
      { path: ROUTES.groups, element: withSuspense(<GroupsPage />) },
      { path: '/g/:slug', element: withSuspense(<GroupPage />) },
      { path: '/g/:slug/c/:channelSlug', element: withSuspense(<ChannelPage />) },
      { path: ROUTES.events, element: withSuspense(<EventsPage />) },
      { path: `${ROUTES.events}/:slug`, element: withSuspense(<EventPage />) },

      // Opportunity surfaces: public to read, gated to act on.
      { path: ROUTES.jobs, element: withSuspense(<JobsPage />) },
      { path: `${ROUTES.jobs}/:slug`, element: withSuspense(<JobPage />) },
      {
        path: `${ROUTES.jobs}/:slug/applications`,
        element: withSuspense(<JobApplicationsPage />),
      },
      { path: ROUTES.freelance, element: withSuspense(<FreelancePage />) },
      { path: `${ROUTES.freelance}/:slug`, element: withSuspense(<GigPage />) },
      {
        path: `${ROUTES.freelance}/:slug/proposals`,
        element: withSuspense(<GigProposalsPage />),
      },
      { path: ROUTES.projects, element: withSuspense(<ProjectsPage />) },
      { path: `${ROUTES.projects}/:slug`, element: withSuspense(<ProjectPage />) },
      { path: ROUTES.playground, element: withSuspense(<PlaygroundPage />) },

      { path: ROUTES.search, element: withSuspense(<SearchPage />) },

      // Marketplace, customer side. The cart and checkout are private.
      // Legacy open-store paths now point at the cash-on-delivery marketplace.
      { path: ROUTES.shop, element: <Navigate to={ROUTES.market} replace /> },
      { path: '/shop/:slug', element: <Navigate to={ROUTES.market} replace /> },
      { path: ROUTES.cart, element: <Navigate to={ROUTES.marketCart} replace /> },
      { path: ROUTES.checkout, element: <Navigate to={ROUTES.marketCart} replace /> },
      { path: ROUTES.orders, element: <Navigate to={ROUTES.marketOrders} replace /> },

      // Learning. Certificate verification is public and needs no session.
      { path: ROUTES.learn, element: withSuspense(<LearnPage />) },
      { path: '/learn/:slug', element: withSuspense(<CoursePage />) },
      // AI tech tips: generated standalone entities, public and indexed.
      // The edge middleware writes their OG/Twitter/JSON-LD shell (block 1d).
      { path: ROUTES.tips, element: withSuspense(<TipsPage />) },
      { path: '/tips/:slug', element: withSuspense(<TipPage />) },
      { path: ROUTES.verifyCertificate, element: withSuspense(<VerifyCertificatePage />) },
      { path: '/verify/:code', element: withSuspense(<VerifyCertificatePage />) },
      { path: ROUTES.notices, element: withSuspense(<NoticesPage />) },
      { path: ROUTES.news, element: withSuspense(<NewsHubPage />) },

      // The badge's price list and its questions are public and indexed: a
      // visitor who cannot see the price cannot decide to pay it, and the answers
      // about what happens to an NID number are the ones worth finding first.
      { path: ROUTES.badge, element: withSuspense(<BadgeOfferPage />) },
      { path: ROUTES.badgeHelp, element: withSuspense(<BadgeHelpPage />) },

      // Public content permalinks. The nested comment address is registered
      // before the post address so React Router resolves the extra segments.
      { path: '/p/:slug/comments/:commentId', element: withSuspense(<PostPage />) },
      { path: '/p/:slug', element: withSuspense(<PostPage />) },
      { path: ROUTES.tags, element: withSuspense(<TagsPage />) },
      { path: '/tag/:slug', element: withSuspense(<TagPage />) },
      { path: '/tag/:slug/:sort', element: withSuspense(<TagPage />) },

      // The automatic achievement system (migration 0213). These sit above
      // `:handle` on purpose: `/badges` would otherwise be read as a member
      // whose handle happens to be "badges".
      { path: ROUTES.badges, element: withSuspense(<BadgesPage />) },
      { path: '/badge/:slug', element: withSuspense(<BadgeDetailPage />) },
      { path: ROUTES.leaderboard, element: withSuspense(<LeaderboardPage />) },
      { path: ROUTES.digest, element: withSuspense(<DigestPage />) },

      // Legacy links for members without usernames now resolve to the public UID permalink.
      { path: '/u/:uid', element: <LegacyProfileUidRedirect /> },

      // Public member permalink: /@username or /@uid until a handle is claimed.
      { path: ':handle', element: withSuspense(<ProfilePage />) },
      { path: '*', element: withSuspense(<NotFoundPage />) },
    ],
  },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
