import { lazy } from 'react'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'

import { AppShell } from '@/components/shell/AppShell'
import RouteError from '@/components/shell/RouteError'
import { RequireAuth } from '@/features/auth/RequireAuth'
import { SessionProvider } from '@/features/auth/SessionProvider'
import { VaultGate } from '@/features/vault/VaultGate'
import { VaultProvider } from '@/features/vault/VaultProvider'
import SignInPage from '@/features/auth/SignInPage'
import DashboardPage from '@/features/dashboard/DashboardPage'
import AccountPage from '@/features/account/AccountPage'
import { ConsentGate } from '@/features/legal/ConsentGate'
import { OnboardingGate } from '@/features/onboarding/OnboardingGate'
import ImprintPage from '@/features/legal/ImprintPage'
import { LegalShell } from '@/features/legal/LegalShell'
import PrivacyPage from '@/features/legal/PrivacyPage'
import CardioPage from '@/features/cardio/CardioPage'
import NotFoundPage from '@/features/account/NotFoundPage'
import FoodPage from '@/features/nutrition/FoodPage'
import AddFoodPage from '@/features/nutrition/AddFoodPage'
import LoggedPortionPage from '@/features/nutrition/LoggedPortionPage'
import RecipesPage from '@/features/nutrition/RecipesPage'
import RecipeEditorPage from '@/features/nutrition/RecipeEditorPage'
import LoggedRecipePage from '@/features/nutrition/LoggedRecipePage'
import GoalsPage from '@/features/goals/GoalsPage'
import WeekPage from '@/features/training/WeekPage'
import SessionPage from '@/features/training/SessionPage'
import TrainingPage from '@/features/training/TrainingPage'
import AddExercisePage from '@/features/training/AddExercisePage'
import RoutineEditorPage from '@/features/routines/RoutineEditorPage'

// Weight is the only screen that pulls in Recharts, which is a third of the
// bundle. Split out, it is fetched by the people who open it rather than by
// everyone on a gym connection.
const WeightPage = lazy(() => import('@/features/weight/WeightPage'))
const ProfilePage = lazy(() => import('@/features/account/ProfilePage'))
const AppearancePage = lazy(() => import('@/features/account/AppearancePage'))
const DataPage = lazy(() => import('@/features/account/DataPage'))
// Seen once per account, and not again by anybody who has been past it.
const WelcomePage = lazy(() => import('@/features/onboarding/WelcomePage'))

// One route, one file (DESIGN.md §7). Everything except /sign-in sits behind
// RequireAuth. There is no public page in Merit and no open sign-up.
const router = createBrowserRouter([
  { path: '/sign-in', element: <SignInPage />, errorElement: <RouteError /> },

  // Outside RequireAuth on purpose. A privacy notice only a signed-in user can
  // read is not published, and § 5 DDG wants an imprint that is `leicht
  // erkennbar, unmittelbar erreichbar und ständig verfügbar`, which is not what
  // a login wall is. They carry the theme and the locale and nothing else.
  {
    element: <LegalShell />,
    errorElement: <RouteError />,
    children: [
      { path: '/legal/privacy', element: <PrivacyPage /> },
      { path: '/legal/imprint', element: <ImprintPage /> },
    ],
  },

  {
    element: <RequireAuth />,
    // On the auth boundary rather than deeper, so it catches a route that
    // throws *and* a lazy chunk that never arrives, the second is what a tab
    // left open across a deploy hits, and it happens before any screen mounts.
    errorElement: <RouteError />,
    children: [
      {
        // The account's key on this device: set up once per account, unlocked
        // once per device (docs/specs/encryption.md). Before consent and the
        // first-run setup, because those are the first things written.
        element: <VaultGate />,
        children: [
          {
            // Explicit Art. 9(2)(a) consent stands between being signed in and using
            // the app: inside RequireAuth because it needs an account to attach to,
            // outside AppShell because it is not a screen of the app but the
            // question asked before there is one.
            element: <ConsentGate />,
            children: [
              // Not inside AppShell: a walkthrough with a tab bar under it is an
              // invitation out through the side door, and the screens those tabs
              // lead to are the empty ones it exists to fill.
              { path: '/welcome', element: <WelcomePage /> },

              {
                // The first sign-in goes to the walkthrough rather than to an
                // empty dashboard. Everything below is the app itself.
                element: <OnboardingGate />,
                children: [
                  {
                    element: <AppShell />,
                    children: [
                      { path: '/', element: <DashboardPage /> },
                      { path: '/food', element: <FoodPage /> },
                      { path: '/food/add', element: <AddFoodPage /> },
                      { path: '/food/entry/:id', element: <LoggedPortionPage /> },
                      { path: '/food/recipes', element: <RecipesPage /> },
                      { path: '/food/recipes/:id', element: <RecipeEditorPage /> },
                      { path: '/food/meal/:id', element: <LoggedRecipePage /> },
                      { path: '/training', element: <WeekPage /> },
                      { path: '/training/day', element: <TrainingPage /> },
                      { path: '/training/session', element: <SessionPage /> },
                      { path: '/training/add', element: <AddExercisePage /> },
                      { path: '/training/routines/:id', element: <RoutineEditorPage /> },
                      { path: '/account', element: <AccountPage /> },
                      { path: '/account/profile', element: <ProfilePage /> },
                      { path: '/account/appearance', element: <AppearancePage /> },
                      { path: '/account/data', element: <DataPage /> },
                      { path: '/cardio', element: <CardioPage /> },
                      { path: '/weight', element: <WeightPage /> },
                      { path: '/goals', element: <GoalsPage /> },
                      { path: '*', element: <NotFoundPage /> },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
])
export default function App() {
  return (
    <SessionProvider>
      <VaultProvider>
        <RouterProvider router={router} />
      </VaultProvider>
    </SessionProvider>
  )
}
